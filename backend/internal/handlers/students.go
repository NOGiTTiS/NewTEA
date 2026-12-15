package handlers

import (
	"fmt"
	"strings"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/models"
	"newtea-backend/internal/services"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
)

// GetStudents returns list of students filtered by room, grade, status or query (scoped by RBAC)
func GetStudents(c *fiber.Ctx) error {
	currentUser := middleware.GetCurrentUser(c)
	if currentUser == nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	roomID := c.Query("room_id")
	gradeLevel := c.QueryInt("grade_level")
	status := c.Query("status")
	search := strings.TrimSpace(c.Query("search"))

	query := database.DB.Model(&models.Student{}).Preload("Room")

	// RBAC scoping: non-Academic/Admin users may only list students within their assigned rooms or courses
	if !middleware.IsAcademicOrAbove(currentUser) {
		if strings.EqualFold(currentUser.Role, "ADVISOR") {
			query = query.Where("students.room_id IN (SELECT room_id FROM room_advisors WHERE user_id = ?)", currentUser.ID)
		} else if strings.EqualFold(currentUser.Role, "DEPT_HEAD") && strings.TrimSpace(currentUser.Department) != "" {
			query = query.Where(
				"students.id IN (SELECT ce.student_id FROM course_enrollments ce JOIN courses c ON c.id = ce.course_id WHERE c.department = ? OR c.created_by_id = ? OR ce.course_id IN (SELECT course_id FROM course_teachers WHERE user_id = ?))",
				currentUser.Department, currentUser.ID, currentUser.ID,
			)
		} else {
			query = query.Where(
				"(students.room_id IN (SELECT room_id FROM room_advisors WHERE user_id = ?) OR students.id IN (SELECT ce.student_id FROM course_enrollments ce JOIN courses c ON c.id = ce.course_id WHERE c.created_by_id = ? OR ce.course_id IN (SELECT course_id FROM course_teachers WHERE user_id = ?)))",
				currentUser.ID, currentUser.ID, currentUser.ID,
			)
		}
	}

	if roomID != "" {
		query = query.Where("students.room_id = ?", roomID)
	} else if gradeLevel > 0 {
		query = query.Joins("JOIN rooms ON rooms.id = students.room_id").Where("rooms.grade_level = ?", gradeLevel)
	}

	if status != "" {
		query = query.Where("students.status = ?", status)
	}

	if search != "" {
		searchPattern := "%" + escapeLikeWildcards(search) + "%"
		query = query.Where("students.student_code ILIKE ? OR students.first_name ILIKE ? OR students.last_name ILIKE ? OR students.elective_group ILIKE ? OR students.language_group ILIKE ?",
			searchPattern, searchPattern, searchPattern, searchPattern, searchPattern)
	}

	var students []models.Student
	if err := query.Order("SPLIT_PART(students.room_id, '.', 1)::int asc, SPLIT_PART(students.room_id, '.', 2)::int asc, students.seat_no asc").Find(&students).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายชื่อนักเรียนได้", err)
	}

	// Hide 13-digit National ID PII from non-ADMIN/non-ACADEMIC users
	if !middleware.IsAcademicOrAbove(currentUser) {
		for i := range students {
			students[i].NationalID = ""
		}
	}

	return c.JSON(fiber.Map{
		"total":    len(students),
		"students": students,
	})
}

// GetStudentByID retrieves student and their audit history (scoped by RBAC)
func GetStudentByID(c *fiber.Ctx) error {
	currentUser := middleware.GetCurrentUser(c)
	if currentUser == nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	id := c.Params("id")
	var student models.Student

	query := database.DB.Preload("Room")
	if uid, err := uuid.Parse(id); err == nil {
		query = query.Where("id = ? OR student_code = ?", uid, id)
	} else {
		query = query.Where("student_code = ?", id)
	}

	if err := query.First(&student).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Student not found"})
	}

	var logs []models.StudentAuditLog
	if !middleware.IsAcademicOrAbove(currentUser) {
		// Verify access to this student via advisory room or taught course
		var allowed int64
		database.DB.Raw(
			`SELECT COUNT(*) FROM students s WHERE s.id = ? AND (
				s.room_id IN (SELECT room_id FROM room_advisors WHERE user_id = ?)
				OR s.id IN (SELECT ce.student_id FROM course_enrollments ce JOIN courses c ON c.id = ce.course_id WHERE c.created_by_id = ? OR ce.course_id IN (SELECT course_id FROM course_teachers WHERE user_id = ?))
			)`,
			student.ID, currentUser.ID, currentUser.ID, currentUser.ID,
		).Scan(&allowed)
		if allowed == 0 && !(strings.EqualFold(currentUser.Role, "DEPT_HEAD") && strings.TrimSpace(currentUser.Department) != "") {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Forbidden: ท่านไม่มีสิทธิ์เข้าถึงข้อมูลนักเรียนรายนี้"})
		}
		student.NationalID = ""
		logs = []models.StudentAuditLog{}
	} else {
		database.DB.Where("student_id = ?", student.StudentCode).Order("changed_at desc").Find(&logs)
	}

	return c.JSON(fiber.Map{
		"student": student,
		"logs":    logs,
	})
}

type UpdateStudentStatusInput struct {
	Status        string `json:"status"`        // ACTIVE, TRANSFERRED, RESIGNED, SUSPENDED
	RoomID        string `json:"roomId"`        // e.g. "4.1"
	SeatNo        *int   `json:"seatNo"`
	LanguageGroup string `json:"languageGroup"` // เกาหลี, ฝรั่งเศส, ญี่ปุ่น, จีน
	ElectiveGroup string `json:"electiveGroup"` // ทัศนศิลป์, ฟุตบอล, ฯลฯ
	Reason        string `json:"reason"`        // เหตุผลการแก้ไข
}

// UpdateStudentStatus updates room/status/groups with audit logging
func UpdateStudentStatus(c *fiber.Ctx) error {
	id := c.Params("id")
	var input UpdateStudentStatusInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var student models.Student
	query := database.DB
	if uid, err := uuid.Parse(id); err == nil {
		query = query.Where("id = ? OR student_code = ?", uid, id)
	} else {
		query = query.Where("student_code = ?", id)
	}

	if err := query.First(&student).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Student not found"})
	}

	user := middleware.GetCurrentUser(c)
	changedBy := "admin"
	if user != nil {
		changedBy = fmt.Sprintf("%s (%s)", user.Name, user.Email)
	}

	// Validate Status against allowlist
	if input.Status != "" {
		input.Status = strings.ToUpper(strings.TrimSpace(input.Status))
		switch input.Status {
		case "ACTIVE", "TRANSFERRED", "RESIGNED", "GRADUATED", "SUSPENDED":
		default:
			return c.Status(400).JSON(fiber.Map{"error": "สถานะนักเรียนไม่ถูกต้อง"})
		}
	}

	// Track changes
	var logsToCreate []models.StudentAuditLog
	oldRoomID := student.RoomID

	if input.Status != "" && input.Status != student.Status {
		logsToCreate = append(logsToCreate, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "STATUS_CHANGE",
			OldValue:  student.Status,
			NewValue:  fmt.Sprintf("%s (เหตุผล: %s)", input.Status, input.Reason),
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
		student.Status = input.Status
	}

	if input.RoomID != "" && input.RoomID != student.RoomID {
		logsToCreate = append(logsToCreate, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "ROOM_CHANGE",
			OldValue:  student.RoomID,
			NewValue:  fmt.Sprintf("%s (เหตุผล: %s)", input.RoomID, input.Reason),
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
		student.RoomID = input.RoomID
	}

	if input.SeatNo != nil && *input.SeatNo != student.SeatNo {
		student.SeatNo = *input.SeatNo
	}

	if input.LanguageGroup != "" && input.LanguageGroup != student.LanguageGroup {
		logsToCreate = append(logsToCreate, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "LANG_CHANGE",
			OldValue:  student.LanguageGroup,
			NewValue:  fmt.Sprintf("%s (เหตุผล: %s)", input.LanguageGroup, input.Reason),
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
		student.LanguageGroup = input.LanguageGroup
	}

	if input.ElectiveGroup != "" && input.ElectiveGroup != student.ElectiveGroup {
		logsToCreate = append(logsToCreate, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "ELECTIVE_CHANGE",
			OldValue:  student.ElectiveGroup,
			NewValue:  fmt.Sprintf("%s (เหตุผล: %s)", input.ElectiveGroup, input.Reason),
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
		student.ElectiveGroup = input.ElectiveGroup
	}

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Save(&student).Error; err != nil {
			return err
		}
		if len(logsToCreate) > 0 {
			if err := tx.Create(&logsToCreate).Error; err != nil {
				return err
			}
		}
		if oldRoomID != "" && oldRoomID != student.RoomID {
			if _, err := services.ReindexRoomSeatNumbersBySGS(tx, oldRoomID); err != nil {
				return err
			}
		}
		if input.RoomID != "" || input.Status != "" || input.SeatNo != nil {
			if _, err := services.ReindexRoomSeatNumbersBySGS(tx, student.RoomID); err != nil {
				return err
			}
			_ = tx.First(&student, "id = ?", student.ID).Error
		}
		if _, err := services.SyncStudentToActiveCourses(tx, student, true); err != nil {
			return err
		}
		return nil
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถอัปเดตข้อมูลนักเรียนได้", err)
	}

	if !middleware.IsAcademicOrAbove(user) {
		student.NationalID = ""
	}

	return c.JSON(fiber.Map{
		"message": "Student updated successfully",
		"student": student,
	})
}

// ImportStudents handles multipart file upload of Excel/CSV students
func ImportStudents(c *fiber.Ctx) error {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Please provide an Excel or CSV file"})
	}
	if fileHeader.Size > 5*1024*1024 {
		return c.Status(400).JSON(fiber.Map{"error": "ขนาดไฟล์ต้องไม่เกิน 5 MB"})
	}

	file, err := fileHeader.Open()
	if err != nil {
		return c.Status(500).JSON(fiber.Map{"error": "Failed to open uploaded file"})
	}
	defer file.Close()

	result, err := services.ParseAndImportStudents(file, fileHeader.Filename)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"error": "ไม่สามารถนำเข้าข้อมูลนักเรียนได้ กรุณาตรวจสอบรูปแบบไฟล์",
		})
	}

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("Imported successfully: %d processed, %d created, %d updated",
			result.TotalProcessed, result.CreatedCount, result.UpdatedCount),
		"result": result,
	})
}

// ImportAdvisors handles multipart file upload of Excel/CSV advisors
func ImportAdvisors(c *fiber.Ctx) error {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Please provide an Excel or CSV file"})
	}
	if fileHeader.Size > 5*1024*1024 {
		return c.Status(400).JSON(fiber.Map{"error": "ขนาดไฟล์ต้องไม่เกิน 5 MB"})
	}

	file, err := fileHeader.Open()
	if err != nil {
		return c.Status(500).JSON(fiber.Map{"error": "Failed to open uploaded file"})
	}
	defer file.Close()

	currentUser := middleware.GetCurrentUser(c)
	result, err := services.ParseAndImportAdvisors(file, fileHeader.Filename, middleware.IsSuperAdmin(currentUser))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"error": "ไม่สามารถนำเข้าข้อมูลครูที่ปรึกษาได้ กรุณาตรวจสอบรูปแบบไฟล์",
		})
	}

	msg := fmt.Sprintf("นำเข้าข้อมูลครูที่ปรึกษาแล้ว: ดำเนินการ %d แถว, จับคู่สำเร็จ %d รายการ", result.TotalProcessed, result.CreatedCount)
	if result.SkippedCount > 0 {
		msg += fmt.Sprintf(", ไม่พบบัญชี %d รายการ", result.SkippedCount)
	}

	return c.JSON(fiber.Map{
		"message": msg,
		"result":  result,
	})
}

// GetStudentTemplate returns CSV template for students with UTF-8 BOM
func GetStudentTemplate(c *fiber.Ctx) error {
	// Prepend UTF-8 BOM so Microsoft Excel on Windows opens Thai text correctly
	csvContent := "\xef\xbb\xbfstudent_id,national_id,prefix,first_name,last_name,room,seat_no,language_group,elective_group,status\n" +
		"50001,1234567890123,นาย,สมชาย,ใจดี,4.1,1,ญี่ปุ่น,,ACTIVE\n" +
		"50002,1234567890124,นางสาว,สมหญิง,รักเรียน,4.13,1,ฝรั่งเศส,ฟุตบอล,ACTIVE\n"

	c.Set("Content-Type", "text/csv; charset=utf-8")
	c.Set("Content-Disposition", "attachment; filename=students_template.csv")
	return c.SendString(csvContent)
}

// GetStudentTemplateXlsx generates native Excel (.xlsx) template
func GetStudentTemplateXlsx(c *fiber.Ctx) error {
	f := excelize.NewFile()
	defer f.Close()

	sheet := "Students"
	f.SetSheetName("Sheet1", sheet)

	headers := []string{"student_id", "national_id", "prefix", "first_name", "last_name", "room", "seat_no", "language_group", "elective_group", "status"}
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		f.SetCellValue(sheet, cell, h)
	}

	// Sample rows
	f.SetCellValue(sheet, "A2", "50001")
	f.SetCellValue(sheet, "B2", "1234567890123")
	f.SetCellValue(sheet, "C2", "นาย")
	f.SetCellValue(sheet, "D2", "สมชาย")
	f.SetCellValue(sheet, "E2", "ใจดี")
	f.SetCellValue(sheet, "F2", "4.1")
	f.SetCellValue(sheet, "G2", 1)
	f.SetCellValue(sheet, "H2", "ญี่ปุ่น")
	f.SetCellValue(sheet, "I2", "")
	f.SetCellValue(sheet, "J2", "ACTIVE")

	f.SetCellValue(sheet, "A3", "50002")
	f.SetCellValue(sheet, "B3", "1234567890124")
	f.SetCellValue(sheet, "C3", "นางสาว")
	f.SetCellValue(sheet, "D3", "สมหญิง")
	f.SetCellValue(sheet, "E3", "รักเรียน")
	f.SetCellValue(sheet, "F3", "4.13")
	f.SetCellValue(sheet, "G3", 1)
	f.SetCellValue(sheet, "H3", "ฝรั่งเศส")
	f.SetCellValue(sheet, "I3", "ฟุตบอล")
	f.SetCellValue(sheet, "J3", "ACTIVE")

	c.Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	c.Set("Content-Disposition", "attachment; filename=students_template.xlsx")
	return f.Write(c.Response().BodyWriter())
}

// GetAdvisorTemplate returns CSV template for advisors (supports email or name; backward-compatible with legacy 6-col format)
func GetAdvisorTemplate(c *fiber.Ctx) error {
	// Prepend UTF-8 BOM so Microsoft Excel on Windows opens Thai text correctly
	csvContent := "\xef\xbb\xbfห้อง,อีเมลหรือชื่อครูที่ปรึกษาคนที่ 1,อีเมลหรือชื่อครูที่ปรึกษาคนที่ 2,อีเมลหรือชื่อครูที่ปรึกษาคนที่ 3\n" +
		"4.1,somchai.j@tn.ac.th,somying.r@tn.ac.th,\n" +
		"4.2,ครูวิชัย มานะ,ครูนารี สุขใจ,\n"

	c.Set("Content-Type", "text/csv; charset=utf-8")
	c.Set("Content-Disposition", "attachment; filename=advisors_template.csv")
	return c.SendString(csvContent)
}

// GetAdvisorTemplateXlsx generates native Excel (.xlsx) template for advisors
func GetAdvisorTemplateXlsx(c *fiber.Ctx) error {
	f := excelize.NewFile()
	defer f.Close()

	sheet := "Advisors"
	f.SetSheetName("Sheet1", sheet)

	headers := []string{"ห้อง", "อีเมลหรือชื่อครูที่ปรึกษาคนที่ 1", "อีเมลหรือชื่อครูที่ปรึกษาคนที่ 2", "อีเมลหรือชื่อครูที่ปรึกษาคนที่ 3"}
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		f.SetCellValue(sheet, cell, h)
	}

	f.SetCellValue(sheet, "A2", "4.1")
	f.SetCellValue(sheet, "B2", "somchai.j@tn.ac.th")
	f.SetCellValue(sheet, "C2", "somying.r@tn.ac.th")
	f.SetCellValue(sheet, "D2", "")

	f.SetCellValue(sheet, "A3", "4.2")
	f.SetCellValue(sheet, "B3", "ครูวิชัย มานะ")
	f.SetCellValue(sheet, "C3", "ครูนารี สุขใจ")
	f.SetCellValue(sheet, "D3", "")

	c.Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	c.Set("Content-Disposition", "attachment; filename=advisors_template.xlsx")
	return f.Write(c.Response().BodyWriter())
}

// CreateStudentInput represents individual student creation payload
type CreateStudentInput struct {
	StudentCode   string `json:"studentId"`
	NationalID    string `json:"nationalId"`
	Prefix        string `json:"prefix"`
	FirstName     string `json:"firstName"`
	LastName      string `json:"lastName"`
	RoomID        string `json:"roomId"`
	SeatNo        int    `json:"seatNo"`
	LanguageGroup string `json:"languageGroup"`
	ElectiveGroup string `json:"electiveGroup"`
	Status        string `json:"status"`
}

// CreateStudent adds a single student to the system
func CreateStudent(c *fiber.Ctx) error {
	var input CreateStudentInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	input.StudentCode = strings.TrimSpace(input.StudentCode)
	input.FirstName = strings.TrimSpace(input.FirstName)
	input.LastName = strings.TrimSpace(input.LastName)
	input.RoomID = strings.TrimSpace(input.RoomID)

	if input.StudentCode == "" || input.FirstName == "" || input.LastName == "" || input.RoomID == "" {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณากรอกรหัสนักเรียน, ชื่อ, นามสกุล และห้องเรียน"})
	}

	// Verify room exists
	var room models.Room
	if err := database.DB.Where("id = ?", input.RoomID).First(&room).Error; err != nil {
		return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("ไม่พบห้องเรียน %s ในระบบ", input.RoomID)})
	}

	// Check duplicate student_code
	var existing models.Student
	if err := database.DB.Where("student_code = ?", input.StudentCode).First(&existing).Error; err == nil {
		return c.Status(409).JSON(fiber.Map{"error": fmt.Sprintf("รหัสนักเรียน %s มีอยู่ในระบบแล้ว", input.StudentCode)})
	}

	// Default status
	status := strings.ToUpper(strings.TrimSpace(input.Status))
	if status == "" {
		status = "ACTIVE"
	}

	// Auto assign seat_no if not provided
	seatNo := input.SeatNo
	if seatNo <= 0 {
		var maxSeat struct{ Max int }
		database.DB.Model(&models.Student{}).Where("room_id = ?", input.RoomID).Select("COALESCE(MAX(seat_no), 0) as max").Scan(&maxSeat)
		seatNo = maxSeat.Max + 1
	}

	student := models.Student{
		ID:            uuid.New(),
		StudentCode:   input.StudentCode,
		NationalID:    strings.TrimSpace(input.NationalID),
		Prefix:        strings.TrimSpace(input.Prefix),
		FirstName:     input.FirstName,
		LastName:      input.LastName,
		RoomID:        input.RoomID,
		SeatNo:        seatNo,
		LanguageGroup: strings.TrimSpace(input.LanguageGroup),
		ElectiveGroup: strings.TrimSpace(input.ElectiveGroup),
		Status:        status,
	}

	var syncRes *services.SyncResult
	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&student).Error; err != nil {
			return err
		}
		if _, err := services.ReindexRoomSeatNumbersBySGS(tx, student.RoomID); err != nil {
			return err
		}
		if err := tx.First(&student, "id = ?", student.ID).Error; err != nil {
			return err
		}
		var syncErr error
		syncRes, syncErr = services.SyncStudentToActiveCourses(tx, student, false)
		if syncErr != nil {
			return syncErr
		}

		user := middleware.GetCurrentUser(c)
		changedBy := "admin"
		if user != nil {
			changedBy = fmt.Sprintf("%s (%s)", user.Name, user.Email)
		}

		if err := tx.Create(&models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "CREATE_STUDENT",
			OldValue:  "-",
			NewValue:  fmt.Sprintf("สร้างนักเรียนใหม่: %s %s %s (ห้อง %s เลขที่ %d)", student.Prefix, student.FirstName, student.LastName, student.RoomID, student.SeatNo),
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		}).Error; err != nil {
			return err
		}
		return nil
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถเพิ่มข้อมูลนักเรียนได้", err)
	}

	return c.Status(201).JSON(fiber.Map{
		"message": "เพิ่มข้อมูลนักเรียนสำเร็จ",
		"student": student,
		"sync":    syncRes,
	})
}

// isValidStudentStatus checks if the provided status is in the supported allowlist.
func isValidStudentStatus(status string) bool {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "ACTIVE", "TRANSFERRED", "RESIGNED", "GRADUATED", "SUSPENDED":
		return true
	default:
		return false
	}
}

// UpdateStudent modifies an existing student's details
func UpdateStudent(c *fiber.Ctx) error {
	id := c.Params("id")
	var input CreateStudentInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	newCode := strings.TrimSpace(input.StudentCode)
	newRoomID := strings.TrimSpace(input.RoomID)
	newStatus := strings.ToUpper(strings.TrimSpace(input.Status))
	newFirstName := strings.TrimSpace(input.FirstName)
	newLastName := strings.TrimSpace(input.LastName)
	newPrefix := strings.TrimSpace(input.Prefix)
	newNationalID := strings.TrimSpace(input.NationalID)
	newLang := strings.TrimSpace(input.LanguageGroup)
	newElective := strings.TrimSpace(input.ElectiveGroup)

	if newStatus != "" && !isValidStudentStatus(newStatus) {
		return c.Status(400).JSON(fiber.Map{"error": "สถานะนักเรียนไม่ถูกต้อง"})
	}

	var student models.Student
	query := database.DB
	if uid, err := uuid.Parse(id); err == nil {
		query = query.Where("id = ? OR student_code = ?", uid, id)
	} else {
		query = query.Where("student_code = ?", id)
	}

	if err := query.First(&student).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบข้อมูลนักเรียน"})
	}

	user := middleware.GetCurrentUser(c)
	changedBy := "admin"
	if user != nil {
		changedBy = fmt.Sprintf("%s (%s)", user.Name, user.Email)
	}

	var logs []models.StudentAuditLog
	oldCode := student.StudentCode
	oldRoomID := student.RoomID
	codeChanged := false
	roomChanged := false
	prefixChanged := false
	groupChanged := false
	statusChanged := false

	if newCode != "" && newCode != student.StudentCode {
		codeChanged = true
		student.StudentCode = newCode
		logs = append(logs, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "STUDENT_CODE_CHANGE",
			OldValue:  oldCode,
			NewValue:  newCode,
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
	}

	if newRoomID != "" && newRoomID != student.RoomID {
		logs = append(logs, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "ROOM_CHANGE",
			OldValue:  student.RoomID,
			NewValue:  newRoomID,
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
		student.RoomID = newRoomID
		roomChanged = true
	}

	if input.SeatNo > 0 && input.SeatNo != student.SeatNo {
		student.SeatNo = input.SeatNo
	}

	if newStatus != "" && newStatus != student.Status {
		logs = append(logs, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "STATUS_CHANGE",
			OldValue:  student.Status,
			NewValue:  newStatus,
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
		student.Status = newStatus
		statusChanged = true
	}

	if newLang != student.LanguageGroup {
		logs = append(logs, models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: student.StudentCode,
			Action:    "LANG_CHANGE",
			OldValue:  student.LanguageGroup,
			NewValue:  newLang,
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		})
		student.LanguageGroup = newLang
		groupChanged = true
	}

	if newElective != student.ElectiveGroup {
		student.ElectiveGroup = newElective
		groupChanged = true
	}

	if newFirstName != "" {
		student.FirstName = newFirstName
	}
	if newLastName != "" {
		student.LastName = newLastName
	}
	if newPrefix != "" {
		if newPrefix != student.Prefix {
			prefixChanged = true
		}
		student.Prefix = newPrefix
	}
	if newNationalID != "" {
		student.NationalID = newNationalID
	}

	var syncRes *services.SyncResult
	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if codeChanged {
			var dupCount int64
			if err := tx.Model(&models.Student{}).
				Where("student_code = ? AND id <> ?", newCode, student.ID).
				Count(&dupCount).Error; err != nil {
				return err
			}
			if dupCount > 0 {
				return fiber.NewError(fiber.StatusConflict, fmt.Sprintf("รหัสนักเรียน %s มีอยู่ในระบบแล้ว", newCode))
			}
		}

		if roomChanged {
			var room models.Room
			if err := tx.Where("id = ?", student.RoomID).First(&room).Error; err != nil {
				return fiber.NewError(fiber.StatusBadRequest, fmt.Sprintf("ไม่พบห้องเรียน %s ในระบบ", student.RoomID))
			}
		}

		if err := tx.Save(&student).Error; err != nil {
			return err
		}

		if codeChanged {
			if err := tx.Model(&models.StudentAuditLog{}).
				Where("student_id = ?", oldCode).
				Update("student_id", newCode).Error; err != nil {
				return err
			}
		}

		if len(logs) > 0 {
			if err := tx.Create(&logs).Error; err != nil {
				return err
			}
		}
		if roomChanged && oldRoomID != "" {
			if _, err := services.ReindexRoomSeatNumbersBySGS(tx, oldRoomID); err != nil {
				return err
			}
		}
		if roomChanged || prefixChanged || statusChanged || codeChanged {
			if _, err := services.ReindexRoomSeatNumbersBySGS(tx, student.RoomID); err != nil {
				return err
			}
			_ = tx.First(&student, "id = ?", student.ID).Error
		}
		var syncErr error
		syncRes, syncErr = services.SyncStudentToActiveCourses(tx, student, roomChanged || groupChanged)
		return syncErr
	}); err != nil {
		if fe, ok := err.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถแก้ไขข้อมูลนักเรียนได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "แก้ไขข้อมูลนักเรียนสำเร็จ",
		"student": student,
		"sync":    syncRes,
	})
}

// ReindexStudentsSGS reindexes student seat numbers according to SGS order (Male+Code -> Female+Code)
// and synchronizes enrollments across active-term courses.
func ReindexStudentsSGS(c *fiber.Ctx) error {
	var body struct {
		RoomID string `json:"roomId"`
	}
	_ = c.BodyParser(&body)

	var roomIDs []string
	if trimmed := strings.TrimSpace(body.RoomID); trimmed != "" {
		roomIDs = []string{trimmed}
	}

	var result *services.SyncResult
	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		var err error
		result, err = services.ReindexAndSyncRooms(tx, roomIDs)
		return err
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถจัดเรียงเลขที่และซิงค์รายวิชาได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "จัดเรียงเลขที่ตามเกณฑ์ SGS และซิงค์รายวิชาสำเร็จ",
		"result":  result,
	})
}

// DeleteStudent removes a student and logs the event
func DeleteStudent(c *fiber.Ctx) error {
	id := c.Params("id")
	var student models.Student
	query := database.DB
	if uid, err := uuid.Parse(id); err == nil {
		query = query.Where("id = ? OR student_code = ?", uid, id)
	} else {
		query = query.Where("student_code = ?", id)
	}

	if err := query.First(&student).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบข้อมูลนักเรียน"})
	}

	user := middleware.GetCurrentUser(c)
	changedBy := "admin"
	if user != nil {
		changedBy = fmt.Sprintf("%s (%s)", user.Name, user.Email)
	}

	// Audit Log
	database.DB.Create(&models.StudentAuditLog{
		ID:        uuid.New(),
		StudentID: student.StudentCode,
		Action:    "DELETE_STUDENT",
		OldValue:  fmt.Sprintf("%s %s %s (ห้อง %s)", student.Prefix, student.FirstName, student.LastName, student.RoomID),
		NewValue:  "ลบข้อมูลนักเรียนออกจากระบบ",
		ChangedBy: changedBy,
		ChangedAt: time.Now(),
	})

	if err := database.DB.Delete(&student).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบข้อมูลนักเรียนได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "ลบข้อมูลนักเรียนสำเร็จ",
	})
}

// BulkDeleteStudentsInput defines request payload for bulk student deletion
type BulkDeleteStudentsInput struct {
	StudentIDs []string `json:"studentIds"`
	Reason     string   `json:"reason"`
}

// BulkDeleteStudents deletes multiple students by IDs with cascade cleanup
func BulkDeleteStudents(c *fiber.Ctx) error {
	var input BulkDeleteStudentsInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if len(input.StudentIDs) == 0 {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาเลือกนักเรียนที่ต้องการลบอย่างน้อย 1 คน"})
	}

	user := middleware.GetCurrentUser(c)
	if !middleware.IsSuperAdmin(user) && len(input.StudentIDs) > 100 {
		return c.Status(403).JSON(fiber.Map{"error": "การลบนักเรียนเกิน 100 คนต่อครั้งสงวนสิทธิ์สำหรับ SUPER_ADMIN เท่านั้น"})
	}
	changedBy := "admin"
	if user != nil {
		changedBy = fmt.Sprintf("%s (%s)", user.Name, user.Email)
	}

	reason := input.Reason
	if reason == "" {
		reason = "ลบข้อมูลนักเรียนแบบกลุ่ม"
	}

	tx := database.DB.Begin()
	if tx.Error != nil {
		return internalError(c, 500, "ไม่สามารถเริ่ม Transaction ได้", tx.Error)
	}
	defer tx.Rollback()

	var uuids []uuid.UUID
	var codes []string
	for _, idStr := range input.StudentIDs {
		if u, err := uuid.Parse(idStr); err == nil {
			uuids = append(uuids, u)
		} else {
			codes = append(codes, idStr)
		}
	}

	var students []models.Student
	q := tx.Model(&models.Student{})
	if len(uuids) > 0 && len(codes) > 0 {
		q = q.Where("id IN (?) OR student_code IN (?)", uuids, codes)
	} else if len(uuids) > 0 {
		q = q.Where("id IN (?)", uuids)
	} else {
		q = q.Where("student_code IN (?)", codes)
	}

	if err := q.Find(&students).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถค้นหาข้อมูลนักเรียนได้", err)
	}

	if len(students) == 0 {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบข้อมูลนักเรียนที่ต้องการลบ"})
	}

	targetStudentUUIDs := make([]uuid.UUID, len(students))
	for i, s := range students {
		targetStudentUUIDs[i] = s.ID
	}

	// Cascade delete scores/evaluations/enrollments while preserving audit logs
	if err := tx.Exec("DELETE FROM student_scores WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE student_id IN (?))", targetStudentUUIDs).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบคะแนนของนักเรียนได้", err)
	}
	if err := tx.Exec("DELETE FROM student_evaluations WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE student_id IN (?))", targetStudentUUIDs).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบผลประเมินของนักเรียนได้", err)
	}
	if err := tx.Exec("DELETE FROM course_enrollments WHERE student_id IN (?)", targetStudentUUIDs).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบการลงทะเบียนเรียนของนักเรียนได้", err)
	}

	if err := tx.Where("id IN (?)", targetStudentUUIDs).Delete(&models.Student{}).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบข้อมูลนักเรียนได้", err)
	}

	if err := tx.Create(&models.StudentAuditLog{
		ID:        uuid.New(),
		StudentID: "BULK_DELETE",
		Action:    "BULK_DELETE_STUDENTS",
		OldValue:  fmt.Sprintf("จำนวน %d คน", len(students)),
		NewValue:  fmt.Sprintf("ลบข้อมูลนักเรียนแบบกลุ่ม (เหตุผล: %s)", reason),
		ChangedBy: changedBy,
		ChangedAt: time.Now(),
	}).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกประวัติการลบได้", err)
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถยืนยันการลบข้อมูลได้", err)
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("ลบข้อมูลนักเรียนสำเร็จ %d คน", len(students)),
		"deletedCount": len(students),
	})
}

// DeleteStudentsByScopeInput defines payload for deleting by room, grade, or all
type DeleteStudentsByScopeInput struct {
	Scope  string `json:"scope"`  // "ALL", "GRADE", "ROOM"
	Target string `json:"target"` // e.g. "6", "4.13" or ""
	Reason string `json:"reason"`
}

// DeleteStudentsByScope removes students by room, grade or entire roster
func DeleteStudentsByScope(c *fiber.Ctx) error {
	var input DeleteStudentsByScopeInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	user := middleware.GetCurrentUser(c)
	changedBy := "admin"
	if user != nil {
		changedBy = fmt.Sprintf("%s (%s)", user.Name, user.Email)
	}

	reason := input.Reason
	if reason == "" {
		reason = "ลบข้อมูลตามขอบเขต"
	}

	tx := database.DB.Begin()
	defer tx.Rollback()

	var students []models.Student
	q := tx.Model(&models.Student{})

	switch input.Scope {
	case "ALL":
		// Delete all students
	case "GRADE":
		if input.Target != "4" && input.Target != "5" && input.Target != "6" {
			return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุระดับชั้นให้ถูกต้อง (4, 5, หรือ 6)"})
		}
		q = q.Where("room_id LIKE ?", input.Target+".%")
	case "ROOM":
		if input.Target == "" {
			return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุห้องเรียน (เช่น 4.1)"})
		}
		q = q.Where("room_id = ?", input.Target)
	default:
		return c.Status(400).JSON(fiber.Map{"error": "ขอบเขตไม่ถูกต้อง (ต้องเป็น ALL, GRADE หรือ ROOM)"})
	}

	if err := q.Find(&students).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถค้นหาข้อมูลนักเรียนได้", err)
	}

	if len(students) == 0 {
		return c.JSON(fiber.Map{
			"message":      "ไม่พบนักเรียนในขอบเขตที่เลือก",
			"deletedCount": 0,
		})
	}

	targetStudentUUIDs := make([]uuid.UUID, len(students))
	targetStudentCodes := make([]string, len(students))
	for i, s := range students {
		targetStudentUUIDs[i] = s.ID
		targetStudentCodes[i] = s.StudentCode
	}

	// Cascade delete with error checks
	if err := tx.Exec("DELETE FROM student_audit_logs WHERE student_id IN (?)", targetStudentCodes).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบประวัตินักเรียนได้", err)
	}
	if err := tx.Exec("DELETE FROM student_scores WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE student_id IN (?))", targetStudentUUIDs).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบคะแนนนักเรียนได้", err)
	}
	if err := tx.Exec("DELETE FROM student_evaluations WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE student_id IN (?))", targetStudentUUIDs).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบผลประเมินนักเรียนได้", err)
	}
	if err := tx.Exec("DELETE FROM course_enrollments WHERE student_id IN (?)", targetStudentUUIDs).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบการลงทะเบียนเรียนได้", err)
	}

	if err := tx.Where("id IN (?)", targetStudentUUIDs).Delete(&models.Student{}).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบข้อมูลนักเรียนได้", err)
	}

	scopeDesc := "ทั้งหมดในระบบ"
	if input.Scope == "GRADE" {
		scopeDesc = fmt.Sprintf("ระดับชั้น ม.%s", input.Target)
	} else if input.Scope == "ROOM" {
		scopeDesc = fmt.Sprintf("ห้อง ม.%s", input.Target)
	}

	if err := tx.Create(&models.StudentAuditLog{
		ID:        uuid.New(),
		StudentID: "SCOPE_DELETE",
		Action:    "DELETE_BY_SCOPE",
		OldValue:  fmt.Sprintf("%s (%d คน)", scopeDesc, len(students)),
		NewValue:  fmt.Sprintf("ล้างข้อมูลนักเรียนตามขอบเขต (เหตุผล: %s)", reason),
		ChangedBy: changedBy,
		ChangedAt: time.Now(),
	}).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกประวัติการลบได้", err)
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถยืนยันการลบข้อมูลได้", err)
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("ล้างข้อมูลนักเรียน%s สำเร็จเรียบร้อยแล้ว (%d คน)", scopeDesc, len(students)),
		"deletedCount": len(students),
	})
}

type CreateAdvisorInput struct {
	RoomID       string `json:"roomId"`       // e.g. "4.1"
	AdvisorOrder int    `json:"advisorOrder"` // 1, 2, 3
	Name         string `json:"name"`         // Name of teacher
	Email        string `json:"email"`        // Optional email
	UserID       string `json:"userId"`       // Optional existing user id
}

// GetRoomAdvisors lists all room advisors grouped by room along with rooms and teachers
func GetRoomAdvisors(c *fiber.Ctx) error {
	var advisors []models.RoomAdvisor
	if err := database.DB.Preload("Room").Preload("User").Order("SPLIT_PART(room_id, '.', 1)::int asc, SPLIT_PART(room_id, '.', 2)::int asc, advisor_order asc").Find(&advisors).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดข้อมูลครูที่ปรึกษาได้", err)
	}

	// Also list all rooms
	var rooms []models.Room
	database.DB.Order("grade_level asc, room_number asc").Find(&rooms)

	// List registered users only for SUPER_ADMIN, ADMIN, or ACADEMIC to avoid leaking school-wide user directory
	currentUser := middleware.GetCurrentUser(c)
	isAcademicOrAbove := middleware.IsAcademicOrAbove(currentUser)
	var teachers []models.User
	if isAcademicOrAbove {
		database.DB.Order("name asc").Find(&teachers)
	} else {
		teachers = []models.User{}
	}

	// Group by room_id (strip email/role from non-Academic/Admin responses)
	type AdvisorDTO struct {
		ID            string `json:"id"`
		Order         int    `json:"order"`
		Name          string `json:"name"`
		Email         string `json:"email,omitempty"`
		UserID        string `json:"userId"`
		IsPlaceholder bool   `json:"isPlaceholder,omitempty"`
	}
	grouped := make(map[string][]AdvisorDTO)
	for i := range advisors {
		a := &advisors[i]
		isPlaceholder := services.IsPlaceholderEmail(a.User.Email)
		email := ""
		if isAcademicOrAbove {
			email = a.User.Email
		} else {
			a.User.Email = ""
			a.User.Role = ""
			a.User.PasswordHash = ""
		}
		grouped[a.RoomID] = append(grouped[a.RoomID], AdvisorDTO{
			ID:            a.ID.String(),
			Order:         a.AdvisorOrder,
			Name:          a.User.Name,
			Email:         email,
			UserID:        a.UserID,
			IsPlaceholder: isPlaceholder,
		})
	}

	return c.JSON(fiber.Map{
		"advisors":       advisors,
		"advisorsByRoom": grouped,
		"rooms":          rooms,
		"teachers":       teachers,
	})
}

// CreateOrAssignAdvisor assigns an advisory teacher to a room (up to 3 advisors per room)
func CreateOrAssignAdvisor(c *fiber.Ctx) error {
	var input CreateAdvisorInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	input.RoomID = strings.TrimSpace(input.RoomID)
	input.Name = strings.TrimSpace(input.Name)
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))

	if input.RoomID == "" || (input.UserID == "" && input.Name == "") {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุห้องเรียนและชื่อครูที่ปรึกษา"})
	}

	if input.AdvisorOrder < 1 || input.AdvisorOrder > 3 {
		input.AdvisorOrder = 1
	}

	// Verify room exists
	var room models.Room
	if err := database.DB.Where("id = ?", input.RoomID).First(&room).Error; err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "ไม่พบห้องเรียน " + input.RoomID})
	}

	currentUser := middleware.GetCurrentUser(c)
	var resultAdvisor models.RoomAdvisor
	var isUpdated bool

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		// Resolve existing User strictly (never auto-create placeholder accounts)
		var user models.User
		if strings.TrimSpace(input.UserID) != "" {
			if err := tx.Where("id = ?", strings.TrimSpace(input.UserID)).First(&user).Error; err != nil {
				return fiber.NewError(fiber.StatusBadRequest, "ไม่พบบัญชีครูที่ระบุในระบบ กรุณาเพิ่มบัญชีผู้ใช้ในหน้า 'จัดการผู้ใช้และสิทธิ์' ก่อน")
			}
		} else {
			var allUsers []models.User
			if err := tx.Order("name asc").Find(&allUsers).Error; err != nil {
				return err
			}
			matched, _, reason := services.MatchExistingTeacher(allUsers, input.Email, input.Name)
			if matched == nil {
				if reason == "" {
					reason = "ไม่พบบัญชีครูในระบบ กรุณาเพิ่มบัญชีผู้ใช้ในหน้า 'จัดการผู้ใช้และสิทธิ์' ก่อนมอบหมายเป็นครูที่ปรึกษา"
				}
				return fiber.NewError(fiber.StatusBadRequest, reason)
			}
			user = *matched
		}

		if strings.EqualFold(user.Role, "SUPER_ADMIN") && !middleware.IsSuperAdmin(currentUser) {
			return fiber.NewError(fiber.StatusForbidden, "ไม่สามารถจัดการบัญชี SUPER_ADMIN ผ่านระบบครูที่ปรึกษาได้")
		}

		// Prevent duplicate same user in the same room at a different advisor_order
		var dupUserAdvisor models.RoomAdvisor
		if err := tx.Where("room_id = ? AND user_id = ? AND advisor_order <> ?", input.RoomID, user.ID, input.AdvisorOrder).First(&dupUserAdvisor).Error; err == nil {
			return fiber.NewError(fiber.StatusBadRequest, fmt.Sprintf("%s เป็นครูที่ปรึกษาห้อง ม.%s (คนที่ %d) อยู่แล้ว", user.Name, input.RoomID, dupUserAdvisor.AdvisorOrder))
		}

		// Check if this room already has an advisor with this order
		var existing models.RoomAdvisor
		if err := tx.Where("room_id = ? AND advisor_order = ?", input.RoomID, input.AdvisorOrder).First(&existing).Error; err == nil {
			existing.UserID = user.ID
			if err := tx.Save(&existing).Error; err != nil {
				return err
			}
			isUpdated = true
			return tx.Preload("Room").Preload("User").First(&resultAdvisor, existing.ID).Error
		}

		advisor := models.RoomAdvisor{
			ID:           uuid.New(),
			RoomID:       input.RoomID,
			UserID:       user.ID,
			AdvisorOrder: input.AdvisorOrder,
		}
		if err := tx.Create(&advisor).Error; err != nil {
			return err
		}
		return tx.Preload("Room").Preload("User").First(&resultAdvisor, advisor.ID).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถบันทึกข้อมูลครูที่ปรึกษาได้", txErr)
	}

	if isUpdated {
		return c.JSON(fiber.Map{
			"message": "อัปเดตข้อมูลครูที่ปรึกษาสำเร็จ",
			"advisor": resultAdvisor,
		})
	}
	return c.Status(201).JSON(fiber.Map{
		"message": "เพิ่มครูที่ปรึกษาประจำห้องสำเร็จ",
		"advisor": resultAdvisor,
	})
}

// UpdateAdvisor updates an existing room advisor assignment (mapping only; never mutates User Email/Name)
func UpdateAdvisor(c *fiber.Ctx) error {
	id := c.Params("id")
	advID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid advisor id"})
	}

	var input CreateAdvisorInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	currentUser := middleware.GetCurrentUser(c)
	var advisor models.RoomAdvisor
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Preload("User").Where("id = ?", advID).First(&advisor).Error; err != nil {
			return fiber.NewError(404, "ไม่พบข้อมูลครูที่ปรึกษา")
		}

		if strings.EqualFold(advisor.User.Role, "SUPER_ADMIN") && !middleware.IsSuperAdmin(currentUser) {
			return fiber.NewError(fiber.StatusForbidden, "ไม่สามารถจัดการบัญชี SUPER_ADMIN ผ่านระบบครูที่ปรึกษาได้")
		}

		if strings.TrimSpace(input.RoomID) != "" {
			var room models.Room
			if err := tx.Where("id = ?", strings.TrimSpace(input.RoomID)).First(&room).Error; err != nil {
				return fiber.NewError(400, "ไม่พบห้องเรียน "+strings.TrimSpace(input.RoomID))
			}
			advisor.RoomID = room.ID
		}
		if input.AdvisorOrder >= 1 && input.AdvisorOrder <= 3 {
			advisor.AdvisorOrder = input.AdvisorOrder
		}

		if strings.TrimSpace(input.UserID) != "" {
			var targetUser models.User
			if err := tx.Where("id = ?", strings.TrimSpace(input.UserID)).First(&targetUser).Error; err != nil {
				return fiber.NewError(400, "ไม่พบข้อมูลผู้ใช้ที่ระบุ")
			}
			if strings.EqualFold(targetUser.Role, "SUPER_ADMIN") && !middleware.IsSuperAdmin(currentUser) {
				return fiber.NewError(fiber.StatusForbidden, "ไม่สามารถจัดการบัญชี SUPER_ADMIN ผ่านระบบครูที่ปรึกษาได้")
			}
			advisor.UserID = targetUser.ID
		} else if strings.TrimSpace(input.Email) != "" || strings.TrimSpace(input.Name) != "" {
			var allUsers []models.User
			if err := tx.Order("name asc").Find(&allUsers).Error; err != nil {
				return err
			}
			matched, _, reason := services.MatchExistingTeacher(allUsers, input.Email, input.Name)
			if matched == nil {
				if reason == "" {
					reason = "ไม่พบบัญชีครูในระบบ กรุณาเพิ่มบัญชีผู้ใช้ในหน้า 'จัดการผู้ใช้และสิทธิ์' ก่อน"
				}
				return fiber.NewError(400, reason)
			}
			if strings.EqualFold(matched.Role, "SUPER_ADMIN") && !middleware.IsSuperAdmin(currentUser) {
				return fiber.NewError(fiber.StatusForbidden, "ไม่สามารถจัดการบัญชี SUPER_ADMIN ผ่านระบบครูที่ปรึกษาได้")
			}
			advisor.UserID = matched.ID
		}

		// Prevent (room_id, advisor_order) and (room_id, user_id) collisions cleanly
		var orderConflict models.RoomAdvisor
		if err := tx.Where("room_id = ? AND advisor_order = ? AND id <> ?", advisor.RoomID, advisor.AdvisorOrder, advisor.ID).First(&orderConflict).Error; err == nil {
			return fiber.NewError(400, fmt.Sprintf("ห้อง ม.%s มีครูที่ปรึกษาคนที่ %d อยู่แล้ว", advisor.RoomID, advisor.AdvisorOrder))
		}
		var userConflict models.RoomAdvisor
		if err := tx.Where("room_id = ? AND user_id = ? AND id <> ?", advisor.RoomID, advisor.UserID, advisor.ID).First(&userConflict).Error; err == nil {
			return fiber.NewError(400, fmt.Sprintf("ครูท่านนี้เป็นที่ปรึกษาห้อง ม.%s (คนที่ %d) อยู่แล้ว", advisor.RoomID, userConflict.AdvisorOrder))
		}

		if err := tx.Save(&advisor).Error; err != nil {
			return err
		}
		return tx.Preload("Room").Preload("User").First(&advisor, advisor.ID).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถแก้ไขข้อมูลครูที่ปรึกษาได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message": "แก้ไขข้อมูลครูที่ปรึกษาสำเร็จ",
		"advisor": advisor,
	})
}

// DeleteAdvisor removes an advisor from a room
func DeleteAdvisor(c *fiber.Ctx) error {
	id := c.Params("id")
	advID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid advisor id"})
	}

	if err := database.DB.Where("id = ?", advID).Delete(&models.RoomAdvisor{}).Error; err != nil {
		return c.Status(500).JSON(fiber.Map{"error": "Failed to delete advisor"})
	}

	return c.JSON(fiber.Map{
		"message": "ลบครูที่ปรึกษาออกจากห้องเรียนสำเร็จ",
	})
}
