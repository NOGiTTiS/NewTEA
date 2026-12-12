package handlers

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/models"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// GetPeriodRound maps period type (1:ก่อนกลาง, 2:กลาง, 3:หลังกลาง, 4:ปลายภาค) to verification round (1, 2, 3)
func GetPeriodRound(periodType int) int {
	switch periodType {
	case 1:
		return 1
	case 2:
		return 2
	case 3, 4:
		return 3
	default:
		return 1
	}
}

// IsRoundLockedTx checks whether editing is locked for a specific verification round inside an open transaction
func IsRoundLockedTx(tx *gorm.DB, courseID uuid.UUID, round int, user *models.User) bool {
	if middleware.IsAdminOrAbove(user) {
		return false // SUPER_ADMIN / ADMIN bypass
	}
	var ver models.CourseVerification
	if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Where("course_id = ? AND round = ?", courseID, round).First(&ver).Error; err != nil {
		return false
	}
	if ver.SGSTransferred || strings.EqualFold(ver.AcademicStatus, "APPROVED") {
		return true
	}
	if ver.TeacherSubmitted && ver.DeptHeadStatus != "REVISE" && ver.AcademicStatus != "REVISE" {
		return true
	}
	return false
}

// IsRoundLocked checks whether editing is locked for a specific verification round
func IsRoundLocked(courseID uuid.UUID, round int, user *models.User) bool {
	if middleware.IsAdminOrAbove(user) {
		return false // SUPER_ADMIN / ADMIN bypass
	}
	var ver models.CourseVerification
	if err := database.DB.Where("course_id = ? AND round = ?", courseID, round).First(&ver).Error; err != nil {
		return false
	}
	if ver.SGSTransferred || strings.EqualFold(ver.AcademicStatus, "APPROVED") {
		return true
	}
	if ver.TeacherSubmitted && ver.DeptHeadStatus != "REVISE" && ver.AcademicStatus != "REVISE" {
		return true
	}
	return false
}

// CheckTeacherRoomPermission validates whether a user can edit scores or evaluations for a specific classroom.
// - SuperAdmins, Admins, and Academic staff can edit any room.
// - In TUNorth's Strict Room Isolation model: each teacher only edits classrooms assigned to them.
// - If a course has only 1 teacher, that teacher has access to all rooms in the course.
func CheckTeacherRoomPermission(courseID uuid.UUID, user *models.User, roomID string) (bool, string) {
	if user == nil {
		return false, "กรุณาเข้าสู่ระบบก่อนทำรายการ"
	}
	if middleware.IsAcademicOrAbove(user) {
		return true, ""
	}

	var myAssignment models.CourseTeacher
	if err := database.DB.Where("course_id = ? AND user_id = ?", courseID, user.ID).First(&myAssignment).Error; err != nil {
		var crs models.Course
		if err2 := database.DB.Select("created_by_id").Where("id = ?", courseID).First(&crs).Error; err2 == nil && crs.CreatedByID == user.ID {
			return true, ""
		}
		return false, "คุณไม่ได้เป็นครูผู้สอนในรายวิชานี้"
	}

	var teacherCount int64
	database.DB.Model(&models.CourseTeacher{}).Where("course_id = ?", courseID).Count(&teacherCount)
	if teacherCount <= 1 {
		return true, ""
	}

	var assignedRooms []string
	if myAssignment.AssignedRooms != "" && myAssignment.AssignedRooms != "[]" {
		_ = json.Unmarshal([]byte(myAssignment.AssignedRooms), &assignedRooms)
	}

	if len(assignedRooms) == 0 {
		return false, fmt.Sprintf("คุณยังไม่ได้รับมอบหมายห้องเรียน %s ในรายวิชานี้", roomID)
	}

	for _, r := range assignedRooms {
		if strings.TrimSpace(r) == strings.TrimSpace(roomID) {
			return true, ""
		}
	}

	return false, fmt.Sprintf("คุณไม่มีสิทธิ์แก้ไขคะแนนของห้อง %s เนื่องจากอยู่ในความรับผิดชอบของครูท่านอื่น", roomID)
}

// CalculateStandardGrade converts a total score (0-100) to standard Thai grade
func CalculateStandardGrade(totalScore float64) string {
	rounded := math.Round(totalScore*100) / 100
	switch {
	case rounded >= 80:
		return "4"
	case rounded >= 75:
		return "3.5"
	case rounded >= 70:
		return "3"
	case rounded >= 65:
		return "2.5"
	case rounded >= 60:
		return "2"
	case rounded >= 55:
		return "1.5"
	case rounded >= 50:
		return "1"
	default:
		return "0"
	}
}

// MapGradeToAspectLevel maps a grade to an assessment level using the criteria config
func MapGradeToAspectLevel(grade string, specialGrade string, criteria AssessmentAspectCriteria, specialRules SpecialGradeCriteria) int {
	if specialGrade == "มส" {
		return specialRules.MsLevel
	}
	if specialGrade == "ร" {
		return specialRules.RLevel
	}
	if specialGrade == "ผ" {
		if criteria.DefaultLevel > 0 {
			return criteria.DefaultLevel
		}
		return 3
	}
	if specialGrade == "มผ" {
		return 0
	}

	gradeVal := 0.0
	switch grade {
	case "4":
		gradeVal = 4.0
	case "3.5":
		gradeVal = 3.5
	case "3":
		gradeVal = 3.0
	case "2.5":
		gradeVal = 2.5
	case "2":
		gradeVal = 2.0
	case "1.5":
		gradeVal = 1.5
	case "1":
		gradeVal = 1.0
	default:
		gradeVal = 0.0
	}

	if gradeVal >= criteria.ExcellentMinGrade {
		return 3
	}
	if gradeVal >= criteria.GoodMinGrade {
		return 2
	}
	if gradeVal >= criteria.PassMinGrade {
		return 1
	}
	return 0
}

// GenerateSubscoresArray returns a JSON array string e.g. "[3,3,3,3,3,3,3,3]"
func GenerateSubscoresArray(count int, level int) string {
	items := make([]int, count)
	for i := 0; i < count; i++ {
		items[i] = level
	}
	bytes, _ := json.Marshal(items)
	return string(bytes)
}

// GenerateDesirableSubscoresArray returns a JSON array string e.g. "[3,3,2,2,2,2,2,3]"
// Items 1, 2, and 8 (indices 0, 1, 7) remain 3 (ดีเยี่ยม) for passing levels (>= 2)
// so that the average summary grade matches the target level consistently.
func GenerateDesirableSubscoresArray(level int) string {
	items := make([]int, 8)
	for i := 0; i < 8; i++ {
		if level >= 2 && (i == 0 || i == 1 || i == 7) {
			items[i] = 3
		} else {
			items[i] = level
		}
	}
	bytes, _ := json.Marshal(items)
	return string(bytes)
}

// CalculateAttendancePercentage computes the attendance percentage and whether student has "มส" (<80%)
func CalculateAttendancePercentage(period1Hours, period2Hours, maxPeriod1Hours, maxPeriod2Hours float64) (float64, bool) {
	maxTotal := maxPeriod1Hours + maxPeriod2Hours
	if maxTotal <= 0 {
		return 100.0, false
	}
	if period1Hours < 0 {
		period1Hours = 0
	}
	if period2Hours < 0 {
		period2Hours = 0
	}
	totalAttended := period1Hours + period2Hours
	pct := math.Round((totalAttended/maxTotal)*1000) / 10
	if pct > 100.0 {
		pct = 100.0
	}
	isMs := pct < 80.0
	return pct, isMs
}

// GetGradebook returns full gradebook data for a course
func GetGradebook(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	roomID := c.Query("room_id")

	// Ensure 3 verification rounds exist (Self-healing)
	_, _ = EnsureVerificationsExist(database.DB, courseID)

	// 1. Fetch Course
	var course models.Course
	err = database.DB.
		Preload("Term").
		Preload("Teachers.User").
		Preload("Verifications", func(db *gorm.DB) *gorm.DB {
			return db.Order("round asc")
		}).
		Where("id = ?", courseID).
		First(&course).Error
	if err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	if course.AttendanceMaxPeriod1 == 0 && course.AttendanceMaxPeriod2 == 0 {
		half := float64(course.TotalHours) / 2.0
		if half <= 0 {
			half = 20.0
		}
		course.AttendanceMaxPeriod1 = half
		course.AttendanceMaxPeriod2 = half
		database.DB.Model(&course).Updates(map[string]interface{}{
			"attendance_max_period1": course.AttendanceMaxPeriod1,
			"attendance_max_period2": course.AttendanceMaxPeriod2,
		})
	}

	// 2. Fetch Score Columns ordered by sequence
	var scoreColumns []models.ScoreColumn
	database.DB.
		Where("course_id = ?", courseID).
		Order("sequence asc, created_at asc").
		Find(&scoreColumns)

	// 3. Fetch Distinct Rooms in Course (prefer rooms with ENROLLED students)
	var rooms []string
	database.DB.Model(&models.CourseEnrollment{}).
		Where("course_id = ? AND status = ?", courseID, "ENROLLED").
		Group("room_id").
		Order("SPLIT_PART(room_id, '.', 1)::int asc, SPLIT_PART(room_id, '.', 2)::int asc").
		Pluck("room_id", &rooms)

	if len(rooms) == 0 {
		database.DB.Model(&models.CourseEnrollment{}).
			Where("course_id = ?", courseID).
			Group("room_id").
			Order("SPLIT_PART(room_id, '.', 1)::int asc, SPLIT_PART(room_id, '.', 2)::int asc").
			Pluck("room_id", &rooms)
	}

	if len(rooms) == 0 && course.TargetRooms != "" {
		_ = json.Unmarshal([]byte(course.TargetRooms), &rooms)
	}

	// 4. Fetch Enrollments with Student, Scores, and Evaluation (ENROLLED students first)
	enrollmentQuery := database.DB.
		Preload("Student").
		Preload("Evaluation").
		Preload("Scores").
		Where("course_id = ?", courseID)

	if roomID != "" {
		enrollmentQuery = enrollmentQuery.Where("room_id = ?", roomID)
	}

	var enrollments []models.CourseEnrollment
	if err := enrollmentQuery.Order("SPLIT_PART(room_id, '.', 1)::int asc, SPLIT_PART(room_id, '.', 2)::int asc, CASE WHEN status = 'ENROLLED' THEN 0 ELSE 1 END asc, seat_no asc").Find(&enrollments).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายชื่อนักเรียนในสมุดเกรดได้", err)
	}

	// 5. Structure data for TanStack Table Grid
	type GradebookStudentDTO struct {
		EnrollmentID   string                  `json:"enrollmentId"`
		StudentID      string                  `json:"studentId"`
		StudentCode    string                  `json:"studentCode"`
		Prefix         string                  `json:"prefix"`
		FirstName      string                  `json:"firstName"`
		LastName       string                  `json:"lastName"`
		RoomID         string                  `json:"roomId"`
		SeatNo         int                     `json:"seatNo"`
		LanguageGroup  string                  `json:"languageGroup"`
		ElectiveGroup  string                  `json:"electiveGroup"`
		Status         string                  `json:"status"`        // Enrollment status e.g. "ENROLLED"
		StudentStatus  string                  `json:"studentStatus"` // Student master status e.g. "ACTIVE", "TRANSFERRED", "RESIGNED", "SUSPENDED"
		Scores         map[string]float64      `json:"scores"`         // scoreColumnId -> score
		AbsentMap      map[string]bool         `json:"absentMap"`      // scoreColumnId -> isAbsent
		RemarksMap     map[string]string       `json:"remarksMap"`     // scoreColumnId -> remarks
		Evaluation     *models.StudentEvaluation `json:"evaluation"`
	}

	studentsDTO := make([]GradebookStudentDTO, len(enrollments))
	activeTotal := 0
	for i, e := range enrollments {
		if strings.EqualFold(e.Status, "ENROLLED") && !(course.Term.IsActive && !strings.EqualFold(e.Student.Status, "ACTIVE")) {
			activeTotal++
		}
		scoresMap := make(map[string]float64)
		absentMap := make(map[string]bool)
		remarksMap := make(map[string]string)

		for _, sc := range e.Scores {
			colKey := sc.ScoreColumnID.String()
			scoresMap[colKey] = sc.Score
			absentMap[colKey] = sc.IsAbsent
			if sc.Remarks != "" {
				remarksMap[colKey] = sc.Remarks
			}
		}

		eval := e.Evaluation
		if eval != nil {
			if eval.AttendanceHoursPeriod1 == 0 && eval.AttendanceHoursPeriod2 == 0 && eval.AttendancePercentage >= 80.0 {
				eval.AttendanceHoursPeriod1 = course.AttendanceMaxPeriod1
				eval.AttendanceHoursPeriod2 = course.AttendanceMaxPeriod2
				if eval.AttendanceHours == 0 {
					eval.AttendanceHours = int(course.AttendanceMaxPeriod1 + course.AttendanceMaxPeriod2)
				}
			}
		}

		studentsDTO[i] = GradebookStudentDTO{
			EnrollmentID:  e.ID.String(),
			StudentID:     e.StudentID.String(),
			StudentCode:   e.Student.StudentCode,
			Prefix:        e.Student.Prefix,
			FirstName:     e.Student.FirstName,
			LastName:      e.Student.LastName,
			RoomID:        e.RoomID,
			SeatNo:        e.SeatNo,
			LanguageGroup: e.Student.LanguageGroup,
			ElectiveGroup: e.Student.ElectiveGroup,
			Status:        e.Status,
			StudentStatus: e.Student.Status,
			Scores:        scoresMap,
			AbsentMap:     absentMap,
			RemarksMap:    remarksMap,
			Evaluation:    eval,
		}
	}

	// 6. Fetch Room Advisors for all rooms in course
	var advisors []models.RoomAdvisor
	if len(rooms) > 0 {
		database.DB.Preload("User").
			Where("room_id IN ?", rooms).
			Order("advisor_order asc").
			Find(&advisors)
	}
	advisorsByRoom := make(map[string][]string)
	for _, a := range advisors {
		if a.User.Name != "" {
			advisorsByRoom[a.RoomID] = append(advisorsByRoom[a.RoomID], a.User.Name)
		}
	}

	return c.JSON(fiber.Map{
		"course":         course,
		"rooms":          rooms,
		"advisorsByRoom": advisorsByRoom,
		"scoreColumns":   scoreColumns,
		"total":          len(studentsDTO),
		"activeTotal":    activeTotal,
		"students":       studentsDTO,
	})
}

// CreateScoreColumnInput defines request body for adding a score column
type CreateScoreColumnInput struct {
	Name       string  `json:"name"`
	MaxScore   float64 `json:"maxScore"`
	Weight     float64 `json:"weight"`
	PeriodType int     `json:"periodType"` // 1:ก่อนกลาง, 2:กลาง, 3:หลังกลาง, 4:ปลายภาค
	Sequence   int     `json:"sequence"`
}

// CreateScoreColumn adds a new column to the gradebook
func CreateScoreColumn(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var input CreateScoreColumnInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if input.Name == "" {
		return c.Status(400).JSON(fiber.Map{"error": "ชื่อช่องคะแนนจำเป็นต้องระบุ"})
	}
	if input.MaxScore <= 0 {
		input.MaxScore = 10.0
	}
	if input.Weight <= 0 {
		input.Weight = input.MaxScore
	}
	if input.PeriodType < 1 || input.PeriodType > 4 {
		input.PeriodType = 1
	}

	// Lock check
	user := middleware.GetCurrentUser(c)
	round := GetPeriodRound(input.PeriodType)
	if IsRoundLocked(courseID, round, user) {
		return c.Status(403).JSON(fiber.Map{
			"error": fmt.Sprintf("ไม่สามารถเพิ่มช่องคะแนนในระยะที่ %d ได้ เนื่องจากส่งตรวจแล้วและตารางถูกล็อก", round),
		})
	}

	// Auto sequence if not specified
	if input.Sequence <= 0 {
		var maxSeq int
		database.DB.Model(&models.ScoreColumn{}).
			Where("course_id = ?", courseID).
			Select("COALESCE(MAX(sequence), 0)").
			Scan(&maxSeq)
		input.Sequence = maxSeq + 1
	}

	column := models.ScoreColumn{
		ID:         uuid.New(),
		CourseID:   courseID,
		Name:       input.Name,
		MaxScore:   input.MaxScore,
		Weight:     input.Weight,
		PeriodType: input.PeriodType,
		Sequence:   input.Sequence,
		CreatedAt:  time.Now(),
	}

	if err := database.DB.Create(&column).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถสร้างคอลัมน์คะแนนได้", err)
	}

	return c.Status(201).JSON(fiber.Map{
		"message": "เพิ่มช่องคะแนนสำเร็จ",
		"column":  column,
	})
}

// UpdateScoreColumn updates an existing score column
func UpdateScoreColumn(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	colIDStr := c.Params("colId")
	colID, err := uuid.Parse(colIDStr)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid column id"})
	}

	var column models.ScoreColumn
	user := middleware.GetCurrentUser(c)

	var input CreateScoreColumnInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND course_id = ?", colID, courseID).First(&column).Error; err != nil {
			return fiber.NewError(404, "Score column not found")
		}

		round := GetPeriodRound(column.PeriodType)
		if IsRoundLockedTx(tx, courseID, round, user) {
			return fiber.NewError(403, fmt.Sprintf("ไม่สามารถแก้ไขช่องคะแนน %s ได้ เนื่องจากระยะที่ %d ส่งตรวจแล้วและถูกล็อก", column.Name, round))
		}

		if input.PeriodType >= 1 && input.PeriodType <= 4 && input.PeriodType != column.PeriodType {
			newRound := GetPeriodRound(input.PeriodType)
			if IsRoundLockedTx(tx, courseID, newRound, user) {
				return fiber.NewError(403, fmt.Sprintf("ไม่สามารถย้ายช่องคะแนนไปยังระยะที่ %d ได้ เนื่องจากระยะที่ %d ส่งตรวจแล้วและถูกล็อก", newRound, newRound))
			}
			column.PeriodType = input.PeriodType
		}

		needsRecalc := false
		maxScoreLowered := false
		if input.Name != "" {
			column.Name = input.Name
		}
		if input.MaxScore > 0 && input.MaxScore != column.MaxScore {
			if input.MaxScore < column.MaxScore {
				maxScoreLowered = true
			}
			column.MaxScore = input.MaxScore
			needsRecalc = true
		}
		if input.Weight > 0 && input.Weight != column.Weight {
			column.Weight = input.Weight
			needsRecalc = true
		}
		if input.Sequence > 0 {
			column.Sequence = input.Sequence
		}

		if err := tx.Save(&column).Error; err != nil {
			return err
		}

		if maxScoreLowered {
			if err := tx.Model(&models.StudentScore{}).
				Where("score_column_id = ? AND score > ?", column.ID, column.MaxScore).
				Update("score", column.MaxScore).Error; err != nil {
				return err
			}
		}

		if needsRecalc {
			var enrollments []models.CourseEnrollment
			if err := tx.Select("id").Where("course_id = ?", courseID).Find(&enrollments).Error; err != nil {
				return err
			}
			enrollmentIDs := make([]uuid.UUID, len(enrollments))
			for i, en := range enrollments {
				enrollmentIDs[i] = en.ID
			}
			if err := recalculateCourseEvaluations(tx, courseID, enrollmentIDs); err != nil {
				return err
			}
		}
		return nil
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถแก้ไขช่องคะแนนได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message": "แก้ไขช่องคะแนนสำเร็จ",
		"column":  column,
	})
}

// DeleteScoreColumn deletes a score column and its associated student scores
func DeleteScoreColumn(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	colIDStr := c.Params("colId")
	colID, err := uuid.Parse(colIDStr)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid column id"})
	}

	var column models.ScoreColumn
	if err := database.DB.Where("id = ? AND course_id = ?", colID, courseID).First(&column).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Score column not found"})
	}

	// Lock check
	user := middleware.GetCurrentUser(c)
	round := GetPeriodRound(column.PeriodType)
	if IsRoundLocked(courseID, round, user) {
		return c.Status(403).JSON(fiber.Map{
			"error": fmt.Sprintf("ไม่สามารถลบช่องคะแนน %s ได้ เนื่องจากระยะที่ %d ส่งตรวจแล้วและถูกล็อก", column.Name, round),
		})
	}

	tx := database.DB.Begin()
	defer tx.Rollback()

	if err := tx.Where("score_column_id = ?", colID).Delete(&models.StudentScore{}).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบคะแนนของช่องคะแนนได้", err)
	}
	if err := tx.Delete(&column).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถลบช่องคะแนนได้", err)
	}

	var enrollIDs []uuid.UUID
	tx.Model(&models.CourseEnrollment{}).Where("course_id = ?", courseID).Pluck("id", &enrollIDs)
	if err := recalculateCourseEvaluations(tx, courseID, enrollIDs); err != nil {
		return internalError(c, 500, "ไม่สามารถคำนวณคะแนนรวมใหม่หลังลบช่องคะแนนได้", err)
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกการลบช่องคะแนนได้", err)
	}

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("ลบช่องคะแนน %s สำเร็จ", column.Name),
	})
}

// ScoreUpdateItem represents an individual student's score in a column
type ScoreUpdateItem struct {
	EnrollmentID  string  `json:"enrollmentId"`
	ScoreColumnID string  `json:"scoreColumnId"`
	Score         float64 `json:"score"`
	IsAbsent      bool    `json:"isAbsent"`
	Remarks       string  `json:"remarks"`
}

// BatchSaveScores handles real-time auto-save of scores and recalculates grades
func BatchSaveScores(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var updates []ScoreUpdateItem
	if err := c.BodyParser(&updates); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if len(updates) == 0 {
		return c.JSON(fiber.Map{"message": "No scores to update"})
	}

	// 1. Fetch all ScoreColumns for this course to calculate weighted total
	var columns []models.ScoreColumn
	database.DB.Where("course_id = ?", courseID).Find(&columns)
	colMap := make(map[uuid.UUID]models.ScoreColumn)
	for _, col := range columns {
		colMap[col.ID] = col
	}

	// Lock check and Room Permission check for incoming score updates
	user := middleware.GetCurrentUser(c)

	// Collect unique enrollment IDs to check room ownership
	var enrollmentUUIDs []uuid.UUID
	for _, u := range updates {
		if eUUID, err := uuid.Parse(u.EnrollmentID); err == nil {
			enrollmentUUIDs = append(enrollmentUUIDs, eUUID)
		}
	}

	var enrollments []models.CourseEnrollment
	database.DB.Where("id IN (?) AND course_id = ?", enrollmentUUIDs, courseID).Find(&enrollments)
	enrollmentRoomMap := make(map[uuid.UUID]string)
	for _, e := range enrollments {
		enrollmentRoomMap[e.ID] = e.RoomID
	}

	// Strictly reject any enrollmentId or scoreColumnId not belonging to this course (prevents cross-course IDOR & lock bypass)
	roomPermCache := make(map[string]bool)
	roundLockCache := make(map[int]bool)
	for _, u := range updates {
		eUUID, err := uuid.Parse(u.EnrollmentID)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"error": "Invalid enrollmentId in batch"})
		}
		roomID, exists := enrollmentRoomMap[eUUID]
		if !exists {
			return c.Status(403).JSON(fiber.Map{"error": "ไม่พบข้อมูลการลงทะเบียนในรายวิชานี้"})
		}
		if roomID != "" {
			if allowed, checked := roomPermCache[roomID]; !checked {
				ok, errMsg := CheckTeacherRoomPermission(courseID, user, roomID)
				if !ok {
					return c.Status(403).JSON(fiber.Map{"error": errMsg})
				}
				roomPermCache[roomID] = true
			} else if !allowed {
				return c.Status(403).JSON(fiber.Map{"error": "ไม่มีสิทธิ์แก้ไขห้องเรียนนี้"})
			}
		}

		scoreColUUID, err := uuid.Parse(u.ScoreColumnID)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"error": "Invalid scoreColumnId in batch"})
		}
		col, colExists := colMap[scoreColUUID]
		if !colExists {
			return c.Status(403).JSON(fiber.Map{"error": "ไม่พบช่องคะแนนในรายวิชานี้"})
		}
		round := GetPeriodRound(col.PeriodType)
		locked, checked := roundLockCache[round]
		if !checked {
			locked = IsRoundLocked(courseID, round, user)
			roundLockCache[round] = locked
		}
		if locked {
			return c.Status(403).JSON(fiber.Map{
				"error": fmt.Sprintf("ไม่สามารถบันทึกคะแนนในช่อง '%s' ได้ เนื่องจากระยะที่ %d ส่งตรวจแล้วและถูกล็อกการแก้ไข", col.Name, round),
			})
		}
	}

	tx := database.DB.Begin()
	if tx.Error != nil {
		return internalError(c, 500, "ไม่สามารถเริ่ม Transaction ได้", tx.Error)
	}
	defer tx.Rollback()

	// Re-verify round locks inside the write transaction (FOR SHARE) to close TOCTOU
	for round := range roundLockCache {
		if IsRoundLockedTx(tx, courseID, round, user) {
			return c.Status(403).JSON(fiber.Map{
				"error": fmt.Sprintf("ไม่สามารถบันทึกคะแนนได้ เนื่องจากระยะที่ %d ส่งตรวจแล้วและถูกล็อกการแก้ไข", round),
			})
		}
	}

	// Collect & deduplicate updates cleanly
	type scoreKey struct {
		enrollmentID uuid.UUID
		columnID     uuid.UUID
	}
	scoreUpdateMap := make(map[scoreKey]models.StudentScore, len(updates))
	affectedEnrollments := make(map[uuid.UUID]bool)

	for _, u := range updates {
		enrollmentUUID, err := uuid.Parse(u.EnrollmentID)
		if err != nil {
			continue
		}
		scoreColUUID, err := uuid.Parse(u.ScoreColumnID)
		if err != nil {
			continue
		}
		affectedEnrollments[enrollmentUUID] = true

		scoreVal := u.Score
		if col, exists := colMap[scoreColUUID]; exists {
			if scoreVal > col.MaxScore {
				scoreVal = col.MaxScore
			}
			if scoreVal < 0 {
				scoreVal = 0
			}
		}

		scoreUpdateMap[scoreKey{enrollmentID: enrollmentUUID, columnID: scoreColUUID}] = models.StudentScore{
			ID:            uuid.New(),
			EnrollmentID:  enrollmentUUID,
			ScoreColumnID: scoreColUUID,
			Score:         scoreVal,
			IsAbsent:      u.IsAbsent,
			Remarks:       u.Remarks,
			UpdatedAt:     time.Now(),
		}
	}

	enrollmentIDList := make([]uuid.UUID, 0, len(affectedEnrollments))
	for eid := range affectedEnrollments {
		enrollmentIDList = append(enrollmentIDList, eid)
	}
	sort.Slice(enrollmentIDList, func(i, j int) bool {
		return enrollmentIDList[i].String() < enrollmentIDList[j].String()
	})

	// Lock affected course_enrollments in deterministic UUID order to prevent concurrent write skew
	if len(enrollmentIDList) > 0 {
		var lockedEnrollments []models.CourseEnrollment
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("course_id = ? AND id IN ?", courseID, enrollmentIDList).
			Order("id asc").
			Find(&lockedEnrollments).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถล็อกข้อมูลการลงทะเบียนได้", err)
		}
	}

	// 2. Batch upsert student_scores
	if len(scoreUpdateMap) > 0 {
		scoreRows := make([]models.StudentScore, 0, len(scoreUpdateMap))
		for _, row := range scoreUpdateMap {
			scoreRows = append(scoreRows, row)
		}
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "enrollment_id"}, {Name: "score_column_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"score", "is_absent", "remarks", "updated_at"}),
		}).CreateInBatches(&scoreRows, 200).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถบันทึกคะแนนนักเรียนได้", err)
		}
	}

	// 3. Batch fetch all scores & evaluations for affected enrollments
	type RecalcResult struct {
		EnrollmentID string  `json:"enrollmentId"`
		TotalScore   float64 `json:"totalScore"`
		Grade        string  `json:"grade"`
		SpecialGrade string  `json:"specialGrade"`
	}
	recalcResults := make([]RecalcResult, 0, len(enrollmentIDList))
	if len(enrollmentIDList) > 0 {
		var allScores []models.StudentScore
		if err := tx.Where("enrollment_id IN ?", enrollmentIDList).Find(&allScores).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถโหลดคะแนนเพื่อคำนวณผลรวมได้", err)
		}
		scoresByEnrollment := make(map[uuid.UUID][]models.StudentScore, len(enrollmentIDList))
		for _, s := range allScores {
			scoresByEnrollment[s.EnrollmentID] = append(scoresByEnrollment[s.EnrollmentID], s)
		}

		var existingEvals []models.StudentEvaluation
		if err := tx.Where("enrollment_id IN ?", enrollmentIDList).Find(&existingEvals).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถโหลดผลการประเมินได้", err)
		}
		evalMap := make(map[uuid.UUID]*models.StudentEvaluation, len(existingEvals))
		for i := range existingEvals {
			evalMap[existingEvals[i].EnrollmentID] = &existingEvals[i]
		}

		criteria := LoadCurrentAssessmentCriteria()
		now := time.Now()
		for _, enrollmentID := range enrollmentIDList {
			var totalScore float64
			for _, s := range scoresByEnrollment[enrollmentID] {
				if s.IsAbsent {
					continue
				}
				col, exists := colMap[s.ScoreColumnID]
				if exists && col.MaxScore > 0 {
					totalScore += (s.Score / col.MaxScore) * col.Weight
				} else {
					totalScore += s.Score
				}
			}
			totalScore = math.Round(totalScore*100) / 100
			grade := CalculateStandardGrade(totalScore)

			eval, exists := evalMap[enrollmentID]
			isNewEval := false
			if !exists {
				isNewEval = true
				eval = &models.StudentEvaluation{
					ID:                   uuid.New(),
					EnrollmentID:         enrollmentID,
					AttendancePercentage: 100.0,
					DesirableSubscores:   "[]",
					ReadingSubscores:     "[]",
					CompetencySubscores:  "[]",
				}
			}

			eval.TotalScore = totalScore
			eval.Grade = grade

			if eval.AttendancePercentage < 80.0 {
				eval.SpecialGrade = "มส"
				eval.Grade = "0"
			} else if eval.SpecialGrade == "มส" {
				eval.SpecialGrade = ""
			} else if eval.SpecialGrade == "ร" || eval.SpecialGrade == "มผ" {
				eval.Grade = "0"
			} else if eval.SpecialGrade == "ผ" {
				eval.Grade = "ผ"
			}

			if !eval.IsOverridden {
				applyAuto3DToEvaluation(eval, criteria)
			}
			eval.UpdatedAt = now

			if isNewEval {
				if err := tx.Create(eval).Error; err != nil {
					return internalError(c, 500, "ไม่สามารถสร้างผลประเมินได้", err)
				}
			} else {
				if err := tx.Model(&models.StudentEvaluation{}).Where("id = ?", eval.ID).Updates(map[string]interface{}{
					"total_score":          eval.TotalScore,
					"grade":                eval.Grade,
					"special_grade":        eval.SpecialGrade,
					"desirable_grade":      eval.DesirableGrade,
					"desirable_subscores":  eval.DesirableSubscores,
					"reading_grade":        eval.ReadingGrade,
					"reading_subscores":    eval.ReadingSubscores,
					"competency_grade":     eval.CompetencyGrade,
					"competency_subscores": eval.CompetencySubscores,
					"updated_at":           eval.UpdatedAt,
				}).Error; err != nil {
					return internalError(c, 500, "ไม่สามารถอัปเดตผลประเมินได้", err)
				}
			}

			recalcResults = append(recalcResults, RecalcResult{
				EnrollmentID: enrollmentID.String(),
				TotalScore:   eval.TotalScore,
				Grade:        eval.Grade,
				SpecialGrade: eval.SpecialGrade,
			})
		}
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกคะแนนได้", err)
	}

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("บันทึกคะแนนสำเร็จ %d รายการ", len(updates)),
		"results": recalcResults,
	})
}

// UpdateStudentEvaluationInput defines payload for teacher overriding assessment/attendance
type UpdateStudentEvaluationInput struct {
	AttendanceHoursPeriod1 *float64 `json:"attendanceHoursPeriod1"`
	AttendanceHoursPeriod2 *float64 `json:"attendanceHoursPeriod2"`
	AttendanceHours        *int     `json:"attendanceHours"`
	AttendancePercentage   *float64 `json:"attendancePercentage"`
	SpecialGrade           *string  `json:"specialGrade"` // มส, ร, ผ, มผ, or ""
	DesirableSubscores     *string  `json:"desirableSubscores"`
	DesirableGrade         *int     `json:"desirableGrade"`
	ReadingSubscores       *string  `json:"readingSubscores"`
	ReadingGrade           *int     `json:"readingGrade"`
	CompetencySubscores    *string  `json:"competencySubscores"`
	CompetencyGrade        *int     `json:"competencyGrade"`
	IsOverridden           *bool    `json:"isOverridden"`
	OverrideReason         string   `json:"overrideReason"`
}

func validateSubscoresSlice(items []int, expectedLen int) error {
	if len(items) != expectedLen {
		return fmt.Errorf("expected %d subscore items", expectedLen)
	}
	for _, v := range items {
		if v < 0 || v > 3 {
			return fmt.Errorf("subscore value must be between 0 and 3")
		}
	}
	return nil
}

func validateSubscoresJSON(raw string, expectedLen int) error {
	var items []int
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return err
	}
	return validateSubscoresSlice(items, expectedLen)
}

func applyAuto3DToEvaluation(eval *models.StudentEvaluation, criteria AssessmentCriteriaConfig) {
	desirableLevel := MapGradeToAspectLevel(eval.Grade, eval.SpecialGrade, criteria.Desirable, criteria.SpecialGradeRules)
	readingLevel := MapGradeToAspectLevel(eval.Grade, eval.SpecialGrade, criteria.Reading, criteria.SpecialGradeRules)
	competencyLevel := MapGradeToAspectLevel(eval.Grade, eval.SpecialGrade, criteria.Competency, criteria.SpecialGradeRules)

	eval.DesirableGrade = desirableLevel
	eval.DesirableSubscores = GenerateDesirableSubscoresArray(desirableLevel)

	readingCount := criteria.Reading.ItemCount
	if readingCount <= 0 {
		readingCount = 5
	}
	eval.ReadingGrade = readingLevel
	eval.ReadingSubscores = GenerateSubscoresArray(readingCount, readingLevel)

	compCount := criteria.Competency.ItemCount
	if compCount <= 0 {
		compCount = 5
	}
	eval.CompetencyGrade = competencyLevel
	eval.CompetencySubscores = GenerateSubscoresArray(compCount, competencyLevel)
}

// UpdateStudentEvaluation allows manual override of student attendance and 3D assessments
func UpdateStudentEvaluation(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	user := middleware.GetCurrentUser(c)
	evalIDStr := c.Params("evalId")
	evalID, err := uuid.Parse(evalIDStr)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid evaluation id"})
	}

	var input UpdateStudentEvaluationInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var eval models.StudentEvaluation
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if IsRoundLockedTx(tx, courseID, 3, user) {
			return fiber.NewError(403, "ไม่สามารถปรับแก้ผลการประเมินหรือเวลาเรียนได้ เนื่องจากระยะที่ 3 (ปลายภาค) ส่งตรวจแล้วและถูกล็อกการแก้ไข")
		}

		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", evalID).First(&eval).Error; err != nil {
			return fiber.NewError(404, "Student evaluation not found")
		}

		var enrollment models.CourseEnrollment
		if err := tx.Where("id = ? AND course_id = ?", eval.EnrollmentID, courseID).First(&enrollment).Error; err != nil {
			return fiber.NewError(403, "ไม่พบข้อมูลการลงทะเบียนในรายวิชานี้")
		}
		allowed, errMsg := CheckTeacherRoomPermission(courseID, user, enrollment.RoomID)
		if !allowed {
			return fiber.NewError(403, errMsg)
		}

		var course models.Course
		if err := tx.Where("id = ?", courseID).First(&course).Error; err != nil {
			return fiber.NewError(404, "Course not found")
		}

		gradeChanged := false
		if input.AttendanceHoursPeriod1 != nil || input.AttendanceHoursPeriod2 != nil {
			if eval.AttendanceHoursPeriod1 == 0 && eval.AttendanceHoursPeriod2 == 0 && eval.AttendancePercentage >= 80 && eval.SpecialGrade != "มส" {
				if course.AttendanceMaxPeriod1 > 0 || course.AttendanceMaxPeriod2 > 0 {
					eval.AttendanceHoursPeriod1 = course.AttendanceMaxPeriod1
					eval.AttendanceHoursPeriod2 = course.AttendanceMaxPeriod2
				}
			}
			if input.AttendanceHoursPeriod1 != nil {
				if *input.AttendanceHoursPeriod1 < 0 {
					return fiber.NewError(400, "ชั่วโมงเรียนต้องไม่ติดลบ")
				}
				eval.AttendanceHoursPeriod1 = *input.AttendanceHoursPeriod1
			}
			if input.AttendanceHoursPeriod2 != nil {
				if *input.AttendanceHoursPeriod2 < 0 {
					return fiber.NewError(400, "ชั่วโมงเรียนต้องไม่ติดลบ")
				}
				eval.AttendanceHoursPeriod2 = *input.AttendanceHoursPeriod2
			}
			pct, _ := CalculateAttendancePercentage(
				eval.AttendanceHoursPeriod1,
				eval.AttendanceHoursPeriod2,
				course.AttendanceMaxPeriod1,
				course.AttendanceMaxPeriod2,
			)
			eval.AttendanceHours = int(math.Round(eval.AttendanceHoursPeriod1 + eval.AttendanceHoursPeriod2))
			eval.AttendancePercentage = pct
			gradeChanged = true
		}

		if input.AttendanceHours != nil && *input.AttendanceHours >= 0 {
			eval.AttendanceHours = *input.AttendanceHours
		}
		if input.AttendancePercentage != nil {
			pct := *input.AttendancePercentage
			if pct < 0 {
				pct = 0
			} else if pct > 100 {
				pct = 100
			}
			eval.AttendancePercentage = pct
			gradeChanged = true
		}

		if input.SpecialGrade != nil {
			sg := strings.TrimSpace(*input.SpecialGrade)
			switch sg {
			case "", "ร", "มส", "ผ", "มผ":
			default:
				return fiber.NewError(400, "รหัสผลการเรียนพิเศษไม่ถูกต้อง (รองรับเฉพาะ ร, มส, ผ, มผ)")
			}
			eval.SpecialGrade = sg
			gradeChanged = true
		}

		// Always enforce < 80% attendance -> มส AFTER SpecialGrade evaluation
		if eval.AttendancePercentage < 80.0 {
			eval.SpecialGrade = "มส"
			eval.Grade = "0"
		} else if eval.SpecialGrade == "มส" && (input.AttendanceHoursPeriod1 != nil || input.AttendanceHoursPeriod2 != nil || input.AttendancePercentage != nil) && input.SpecialGrade == nil {
			eval.SpecialGrade = ""
			eval.Grade = CalculateStandardGrade(eval.TotalScore)
		} else if eval.SpecialGrade == "มส" || eval.SpecialGrade == "ร" || eval.SpecialGrade == "มผ" {
			eval.Grade = "0"
		} else if eval.SpecialGrade == "ผ" {
			eval.Grade = "ผ"
		} else {
			eval.Grade = CalculateStandardGrade(eval.TotalScore)
		}

		if input.DesirableSubscores != nil {
			if err := validateSubscoresJSON(*input.DesirableSubscores, 8); err != nil {
				return fiber.NewError(400, "รูปแบบข้อมูลคะแนนคุณลักษณะไม่ถูกต้อง")
			}
			eval.DesirableSubscores = *input.DesirableSubscores
		}
		if input.DesirableGrade != nil && *input.DesirableGrade >= 0 && *input.DesirableGrade <= 3 {
			eval.DesirableGrade = *input.DesirableGrade
		}
		if input.ReadingSubscores != nil {
			if err := validateSubscoresJSON(*input.ReadingSubscores, 5); err != nil {
				return fiber.NewError(400, "รูปแบบข้อมูลคะแนนการอ่านฯ ไม่ถูกต้อง")
			}
			eval.ReadingSubscores = *input.ReadingSubscores
		}
		if input.ReadingGrade != nil && *input.ReadingGrade >= 0 && *input.ReadingGrade <= 3 {
			eval.ReadingGrade = *input.ReadingGrade
		}
		if input.CompetencySubscores != nil {
			if err := validateSubscoresJSON(*input.CompetencySubscores, 5); err != nil {
				return fiber.NewError(400, "รูปแบบข้อมูลคะแนนสมรรถนะไม่ถูกต้อง")
			}
			eval.CompetencySubscores = *input.CompetencySubscores
		}
		if input.CompetencyGrade != nil && *input.CompetencyGrade >= 0 && *input.CompetencyGrade <= 3 {
			eval.CompetencyGrade = *input.CompetencyGrade
		}

		if input.IsOverridden != nil {
			eval.IsOverridden = *input.IsOverridden
		}
		if input.OverrideReason != "" {
			eval.OverrideReason = input.OverrideReason
		}

		if gradeChanged && !eval.IsOverridden {
			applyAuto3DToEvaluation(&eval, LoadCurrentAssessmentCriteria())
		}

		eval.UpdatedAt = time.Now()
		return tx.Save(&eval).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถอัปเดตผลการประเมินได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message":    "ปรับแก้ผลการประเมินสำเร็จ",
		"evaluation": eval,
	})
}

// ResetScoreColumnsToDefault resets a course's columns to the standard 8 columns:
// 10+10+10 / 20 / 10+10+10 / 20
func ResetScoreColumnsToDefault(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	user := middleware.GetCurrentUser(c)
	if IsRoundLocked(courseID, 1, user) || IsRoundLocked(courseID, 2, user) || IsRoundLocked(courseID, 3, user) {
		return c.Status(403).JSON(fiber.Map{
			"error": "ไม่สามารถรีเซ็ตช่องคะแนนได้ เนื่องจากมีระยะที่ส่งตรวจแล้วและถูกล็อกการแก้ไข",
		})
	}

	tx := database.DB.Begin()
	defer tx.Rollback()

	// 1. Delete existing scores for this course's columns
	var existingCols []models.ScoreColumn
	tx.Where("course_id = ?", courseID).Find(&existingCols)
	colIDs := make([]uuid.UUID, len(existingCols))
	for i, col := range existingCols {
		colIDs[i] = col.ID
	}
	if len(colIDs) > 0 {
		if err := tx.Where("score_column_id IN (?)", colIDs).Delete(&models.StudentScore{}).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถลบคะแนนเดิมได้", err)
		}
		if err := tx.Where("course_id = ?", courseID).Delete(&models.ScoreColumn{}).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถลบช่องคะแนนเดิมได้", err)
		}
	}

	// 2. Create default columns
	defaultCols := GetDefaultScoreColumns(courseID)
	for _, col := range defaultCols {
		if err := tx.Create(&col).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถสร้างช่องคะแนนมาตรฐานได้", err)
		}
	}

	// 3. Recalculate student evaluations now that scores were cleared
	var enrollIDs []uuid.UUID
	tx.Model(&models.CourseEnrollment{}).Where("course_id = ?", courseID).Pluck("id", &enrollIDs)
	if err := recalculateCourseEvaluations(tx, courseID, enrollIDs); err != nil {
		return internalError(c, 500, "ไม่สามารถคำนวณคะแนนรวมใหม่หลังรีเซ็ตช่องคะแนนได้", err)
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถรีเซ็ตช่องคะแนนได้", err)
	}

	var newCols []models.ScoreColumn
	database.DB.Where("course_id = ?", courseID).Order("sequence asc").Find(&newCols)

	return c.JSON(fiber.Map{
		"message": "รีเซ็ตช่องคะแนนเป็นค่ามาตรฐาน (10+10+10 / 20 / 10+10+10 / 20) สำเร็จ",
		"columns": newCols,
	})
}

// EvaluationBatchItem represents payload item for bulk saving evaluations (3D and attendance)
type EvaluationBatchItem struct {
	EnrollmentID           string   `json:"enrollmentId"`
	AttendanceHoursPeriod1 *float64 `json:"attendanceHoursPeriod1,omitempty"`
	AttendanceHoursPeriod2 *float64 `json:"attendanceHoursPeriod2,omitempty"`
	DesirableSubscores     *[]int   `json:"desirableSubscores,omitempty"`
	DesirableGrade         *int     `json:"desirableGrade,omitempty"`
	ReadingSubscores       *[]int   `json:"readingSubscores,omitempty"`
	ReadingGrade           *int     `json:"readingGrade,omitempty"`
	CompetencySubscores    *[]int   `json:"competencySubscores,omitempty"`
	CompetencyGrade        *int     `json:"competencyGrade,omitempty"`
	IsOverridden           *bool    `json:"isOverridden,omitempty"`
}

// BatchSaveEvaluations updates 3D evaluations and attendance in batch
func BatchSaveEvaluations(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	user := middleware.GetCurrentUser(c)
	if IsRoundLocked(courseID, 3, user) {
		return c.Status(403).JSON(fiber.Map{
			"error": "ไม่สามารถบันทึกการประเมินหรือเวลาเรียนได้ เนื่องจากระยะที่ 3 (ปลายภาค) ส่งตรวจแล้วและถูกล็อกการแก้ไข",
		})
	}

	var updates []EvaluationBatchItem
	if err := c.BodyParser(&updates); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if len(updates) == 0 {
		return c.JSON(fiber.Map{"message": "No evaluations to update"})
	}

	// Collect enrollment UUIDs and verify Room Permissions
	var evalEnrollmentUUIDs []uuid.UUID
	for _, u := range updates {
		if eUUID, err := uuid.Parse(u.EnrollmentID); err == nil {
			evalEnrollmentUUIDs = append(evalEnrollmentUUIDs, eUUID)
		}
	}

	var evalEnrollments []models.CourseEnrollment
	database.DB.Where("id IN (?) AND course_id = ?", evalEnrollmentUUIDs, courseID).Find(&evalEnrollments)
	evalEnrollmentRoomMap := make(map[uuid.UUID]string)
	for _, e := range evalEnrollments {
		evalEnrollmentRoomMap[e.ID] = e.RoomID
	}

	roomPermCache := make(map[string]bool)
	for _, u := range updates {
		eUUID, err := uuid.Parse(u.EnrollmentID)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"error": "Invalid enrollmentId in batch"})
		}
		roomID, exists := evalEnrollmentRoomMap[eUUID]
		if !exists {
			return c.Status(403).JSON(fiber.Map{"error": "ไม่พบข้อมูลการลงทะเบียนในรายวิชานี้"})
		}
		if roomID != "" {
			if _, checked := roomPermCache[roomID]; !checked {
				allowed, errMsg := CheckTeacherRoomPermission(courseID, user, roomID)
				if !allowed {
					return c.Status(403).JSON(fiber.Map{"error": errMsg})
				}
				roomPermCache[roomID] = true
			}
		}
	}

	var course models.Course
	database.DB.Where("id = ?", courseID).First(&course)
	if course.AttendanceMaxPeriod1 == 0 && course.AttendanceMaxPeriod2 == 0 {
		half := float64(course.TotalHours) / 2.0
		if half <= 0 {
			half = 20.0
		}
		course.AttendanceMaxPeriod1 = half
		course.AttendanceMaxPeriod2 = half
	}

	tx := database.DB.Begin()
	if tx.Error != nil {
		return internalError(c, 500, "ไม่สามารถเริ่ม Transaction ได้", tx.Error)
	}
	defer tx.Rollback()

	if IsRoundLockedTx(tx, courseID, 3, user) {
		return c.Status(403).JSON(fiber.Map{
			"error": "ไม่สามารถบันทึกการประเมินหรือเวลาเรียนได้ เนื่องจากระยะที่ 3 (ปลายภาค) ส่งตรวจแล้วและถูกล็อกการแก้ไข",
		})
	}

	criteria := LoadCurrentAssessmentCriteria()
	for _, u := range updates {
		enrollmentUUID, err := uuid.Parse(u.EnrollmentID)
		if err != nil {
			continue
		}

		var eval models.StudentEvaluation
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("enrollment_id = ?", enrollmentUUID).First(&eval).Error
		isNew := false
		if err == gorm.ErrRecordNotFound {
			isNew = true
			eval = models.StudentEvaluation{
				ID:                     uuid.New(),
				EnrollmentID:           enrollmentUUID,
				AttendanceHoursPeriod1: course.AttendanceMaxPeriod1,
				AttendanceHoursPeriod2: course.AttendanceMaxPeriod2,
				AttendanceHours:        int(course.AttendanceMaxPeriod1 + course.AttendanceMaxPeriod2),
				AttendancePercentage:   100.0,
				Grade:                  "0",
				DesirableSubscores:     "[]",
				ReadingSubscores:       "[]",
				CompetencySubscores:    "[]",
			}
		} else if err != nil {
			return internalError(c, 500, "ไม่สามารถโหลดข้อมูลผลประเมินได้", err)
		}

		// Backfill uninitialized legacy 0/0 rows before partial period update so students aren't falsely marked มส
		if !isNew && eval.AttendanceHoursPeriod1 == 0 && eval.AttendanceHoursPeriod2 == 0 && eval.AttendancePercentage >= 80 && eval.SpecialGrade != "มส" {
			if course.AttendanceMaxPeriod1 > 0 || course.AttendanceMaxPeriod2 > 0 {
				eval.AttendanceHoursPeriod1 = course.AttendanceMaxPeriod1
				eval.AttendanceHoursPeriod2 = course.AttendanceMaxPeriod2
			}
		}

		// Update Attendance Period 1 & 2 (clamped to >= 0)
		attendanceChanged := false
		if u.AttendanceHoursPeriod1 != nil {
			val := *u.AttendanceHoursPeriod1
			if val < 0 {
				val = 0
			}
			eval.AttendanceHoursPeriod1 = val
			attendanceChanged = true
		}
		if u.AttendanceHoursPeriod2 != nil {
			val := *u.AttendanceHoursPeriod2
			if val < 0 {
				val = 0
			}
			eval.AttendanceHoursPeriod2 = val
			attendanceChanged = true
		}

		if attendanceChanged {
			pct, isMs := CalculateAttendancePercentage(
				eval.AttendanceHoursPeriod1,
				eval.AttendanceHoursPeriod2,
				course.AttendanceMaxPeriod1,
				course.AttendanceMaxPeriod2,
			)
			totalAtt := eval.AttendanceHoursPeriod1 + eval.AttendanceHoursPeriod2
			maxTotal := course.AttendanceMaxPeriod1 + course.AttendanceMaxPeriod2
			if maxTotal > 0 && totalAtt > maxTotal {
				totalAtt = maxTotal
			}
			eval.AttendanceHours = int(math.Round(totalAtt))
			eval.AttendancePercentage = pct

			if isMs {
				eval.SpecialGrade = "มส"
				eval.Grade = "0"
			} else if eval.SpecialGrade == "มส" {
				eval.SpecialGrade = ""
				eval.Grade = CalculateStandardGrade(eval.TotalScore)
			}
		}

		if u.DesirableSubscores != nil {
			if err := validateSubscoresSlice(*u.DesirableSubscores, 8); err != nil {
				return c.Status(400).JSON(fiber.Map{"error": "ข้อมูลคะแนนคุณลักษณะไม่ถูกต้อง"})
			}
			bytes, _ := json.Marshal(*u.DesirableSubscores)
			eval.DesirableSubscores = string(bytes)
		}
		if u.DesirableGrade != nil && *u.DesirableGrade >= 0 && *u.DesirableGrade <= 3 {
			eval.DesirableGrade = *u.DesirableGrade
		}
		if u.ReadingSubscores != nil {
			if err := validateSubscoresSlice(*u.ReadingSubscores, 5); err != nil {
				return c.Status(400).JSON(fiber.Map{"error": "ข้อมูลคะแนนการอ่านฯ ไม่ถูกต้อง"})
			}
			bytes, _ := json.Marshal(*u.ReadingSubscores)
			eval.ReadingSubscores = string(bytes)
		}
		if u.ReadingGrade != nil && *u.ReadingGrade >= 0 && *u.ReadingGrade <= 3 {
			eval.ReadingGrade = *u.ReadingGrade
		}
		if u.CompetencySubscores != nil {
			if err := validateSubscoresSlice(*u.CompetencySubscores, 5); err != nil {
				return c.Status(400).JSON(fiber.Map{"error": "ข้อมูลคะแนนสมรรถนะไม่ถูกต้อง"})
			}
			bytes, _ := json.Marshal(*u.CompetencySubscores)
			eval.CompetencySubscores = string(bytes)
		}
		if u.CompetencyGrade != nil && *u.CompetencyGrade >= 0 && *u.CompetencyGrade <= 3 {
			eval.CompetencyGrade = *u.CompetencyGrade
		}
		if u.IsOverridden != nil {
			eval.IsOverridden = *u.IsOverridden
		}
		if attendanceChanged && !eval.IsOverridden && u.DesirableGrade == nil && u.ReadingGrade == nil && u.CompetencyGrade == nil {
			applyAuto3DToEvaluation(&eval, criteria)
		}
		if u.IsOverridden != nil {
			eval.IsOverridden = *u.IsOverridden
		}
		eval.UpdatedAt = time.Now()

		if isNew {
			if err := tx.Create(&eval).Error; err != nil {
				return internalError(c, 500, "ไม่สามารถสร้างผลประเมินได้", err)
			}
		} else {
			if err := tx.Save(&eval).Error; err != nil {
				return internalError(c, 500, "ไม่สามารถบันทึกผลประเมินได้", err)
			}
		}
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกผลประเมินได้", err)
	}

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("บันทึกการประเมินสำเร็จ %d รายการ", len(updates)),
	})
}

// UpdateCourseAttendanceConfigInput payload for updating max attendance period hours
type UpdateCourseAttendanceConfigInput struct {
	AttendanceMaxPeriod1 float64 `json:"attendanceMaxPeriod1"`
	AttendanceMaxPeriod2 float64 `json:"attendanceMaxPeriod2"`
}

// UpdateCourseAttendanceConfig updates course attendance max hours and recalculates evaluations
func UpdateCourseAttendanceConfig(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	user := middleware.GetCurrentUser(c)
	if IsRoundLocked(courseID, 3, user) {
		return c.Status(403).JSON(fiber.Map{
			"error": "ไม่สามารถแก้ไขการตั้งค่าเวลาเรียนได้ เนื่องจากระยะที่ 3 (ปลายภาค) ส่งตรวจแล้วและถูกล็อกการแก้ไข",
		})
	}

	var input UpdateCourseAttendanceConfigInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if input.AttendanceMaxPeriod1 < 0 || input.AttendanceMaxPeriod2 < 0 || (input.AttendanceMaxPeriod1+input.AttendanceMaxPeriod2) <= 0 {
		return c.Status(400).JSON(fiber.Map{"error": "เวลาเรียนเต็มต้องมากกว่า 0 ชม."})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	oldMaxP1 := course.AttendanceMaxPeriod1
	oldMaxP2 := course.AttendanceMaxPeriod2

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if IsRoundLockedTx(tx, courseID, 3, user) {
			return fiber.NewError(403, "ไม่สามารถแก้ไขการตั้งค่าเวลาเรียนได้ เนื่องจากระยะที่ 3 (ปลายภาค) ส่งตรวจแล้วและถูกล็อกการแก้ไข")
		}

		course.AttendanceMaxPeriod1 = input.AttendanceMaxPeriod1
		course.AttendanceMaxPeriod2 = input.AttendanceMaxPeriod2
		if err := tx.Save(&course).Error; err != nil {
			return err
		}

		var enrollments []models.CourseEnrollment
		if err := tx.Preload("Evaluation").Where("course_id = ?", courseID).Find(&enrollments).Error; err != nil {
			return err
		}

		for _, en := range enrollments {
			if en.Evaluation != nil {
				eval := en.Evaluation
				// Backfill uninitialized 0/0 rows so changing max hours does not mark everyone มส
				if eval.AttendanceHoursPeriod1 == 0 && eval.AttendanceHoursPeriod2 == 0 && eval.AttendancePercentage >= 80 && eval.SpecialGrade != "มส" {
					if oldMaxP1 > 0 || oldMaxP2 > 0 {
						eval.AttendanceHoursPeriod1 = oldMaxP1
						eval.AttendanceHoursPeriod2 = oldMaxP2
					} else {
						eval.AttendanceHoursPeriod1 = course.AttendanceMaxPeriod1
						eval.AttendanceHoursPeriod2 = course.AttendanceMaxPeriod2
					}
				}
				pct, isMs := CalculateAttendancePercentage(
					eval.AttendanceHoursPeriod1,
					eval.AttendanceHoursPeriod2,
					course.AttendanceMaxPeriod1,
					course.AttendanceMaxPeriod2,
				)
				eval.AttendanceHours = int(math.Round(eval.AttendanceHoursPeriod1 + eval.AttendanceHoursPeriod2))
				eval.AttendancePercentage = pct
				if isMs {
					eval.SpecialGrade = "มส"
					eval.Grade = "0"
				} else if eval.SpecialGrade == "มส" {
					eval.SpecialGrade = ""
					eval.Grade = CalculateStandardGrade(eval.TotalScore)
				}
				eval.UpdatedAt = time.Now()
				if err := tx.Save(eval).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถบันทึกการตั้งค่าเวลาเรียนเต็มได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message": "บันทึกการตั้งค่าเวลาเรียนเต็มสำเร็จ",
		"course":  course,
	})
}

// AutoCalculateEvaluations recalculates 3D evaluations for all students in course based on Admin Criteria
func AutoCalculateEvaluations(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	user := middleware.GetCurrentUser(c)
	if IsRoundLocked(courseID, 3, user) {
		return c.Status(403).JSON(fiber.Map{
			"error": "ไม่สามารถคำนวณการประเมิน 3 ด้านอัตโนมัติได้ เนื่องจากระยะที่ 3 (ปลายภาค) ส่งตรวจแล้วและถูกล็อกการแก้ไข",
		})
	}

	criteria := LoadCurrentAssessmentCriteria()

	query := database.DB.Preload("Evaluation").Where("course_id = ? AND status = ?", courseID, "ENROLLED")
	if roomID := c.Query("room_id"); roomID != "" && roomID != "ALL" {
		allowed, errMsg := CheckTeacherRoomPermission(courseID, user, roomID)
		if !allowed {
			return c.Status(403).JSON(fiber.Map{"error": errMsg})
		}
		query = query.Where("room_id = ?", roomID)
	} else if user != nil && !middleware.IsAcademicOrAbove(user) {
		var myAssignment models.CourseTeacher
		if err := database.DB.Where("course_id = ? AND user_id = ?", courseID, user.ID).First(&myAssignment).Error; err != nil {
			return c.Status(403).JSON(fiber.Map{"error": "คุณไม่ได้เป็นครูผู้สอนในรายวิชานี้"})
		}
		var teacherCount int64
		database.DB.Model(&models.CourseTeacher{}).Where("course_id = ?", courseID).Count(&teacherCount)
		if teacherCount > 1 {
			var assignedRooms []string
			if myAssignment.AssignedRooms != "" && myAssignment.AssignedRooms != "[]" {
				_ = json.Unmarshal([]byte(myAssignment.AssignedRooms), &assignedRooms)
			}
			if len(assignedRooms) == 0 {
				return c.Status(403).JSON(fiber.Map{"error": "คุณยังไม่ได้รับมอบหมายห้องเรียนในรายวิชานี้"})
			}
			query = query.Where("room_id IN (?)", assignedRooms)
		}
	}

	var enrollments []models.CourseEnrollment
	if err := query.Find(&enrollments).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายชื่อนักเรียนในวิชาได้", err)
	}

	tx := database.DB.Begin()
	defer tx.Rollback()
	count := 0

	for _, en := range enrollments {
		var eval models.StudentEvaluation
		isNew := false
		if en.Evaluation != nil {
			eval = *en.Evaluation
		} else {
			isNew = true
			eval = models.StudentEvaluation{
				ID:                   uuid.New(),
				EnrollmentID:         en.ID,
				AttendancePercentage: 100.0,
				Grade:                "0",
				DesirableSubscores:   "[]",
				ReadingSubscores:     "[]",
				CompetencySubscores:  "[]",
			}
		}

		desirableLevel := MapGradeToAspectLevel(eval.Grade, eval.SpecialGrade, criteria.Desirable, criteria.SpecialGradeRules)
		readingLevel := MapGradeToAspectLevel(eval.Grade, eval.SpecialGrade, criteria.Reading, criteria.SpecialGradeRules)
		competencyLevel := MapGradeToAspectLevel(eval.Grade, eval.SpecialGrade, criteria.Competency, criteria.SpecialGradeRules)

		eval.DesirableGrade = desirableLevel
		eval.DesirableSubscores = GenerateDesirableSubscoresArray(desirableLevel)

		readingCount := criteria.Reading.ItemCount
		if readingCount <= 0 {
			readingCount = 5
		}
		eval.ReadingGrade = readingLevel
		eval.ReadingSubscores = GenerateSubscoresArray(readingCount, readingLevel)

		compCount := criteria.Competency.ItemCount
		if compCount <= 0 {
			compCount = 5
		}
		eval.CompetencyGrade = competencyLevel
		eval.CompetencySubscores = GenerateSubscoresArray(compCount, competencyLevel)

		eval.IsOverridden = false
		eval.UpdatedAt = time.Now()

		if isNew {
			if err := tx.Create(&eval).Error; err != nil {
				return internalError(c, 500, "ไม่สามารถบันทึกผลประเมินได้", err)
			}
		} else {
			if err := tx.Save(&eval).Error; err != nil {
				return internalError(c, 500, "ไม่สามารถบันทึกผลประเมินได้", err)
			}
		}
		count++
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถคำนวณการประเมิน 3 ด้านอัตโนมัติได้", err)
	}

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("คำนวณการประเมิน 3 ด้านอัตโนมัติสำเร็จ %d คน (ตามเกณฑ์ของโรงเรียน)", count),
	})
}

func recalculateCourseEvaluations(tx *gorm.DB, courseID uuid.UUID, enrollmentIDs []uuid.UUID) error {
	if len(enrollmentIDs) == 0 {
		return nil
	}
	var columns []models.ScoreColumn
	if err := tx.Where("course_id = ?", courseID).Find(&columns).Error; err != nil {
		return err
	}
	colMap := make(map[uuid.UUID]models.ScoreColumn, len(columns))
	for _, col := range columns {
		colMap[col.ID] = col
	}

	var allScores []models.StudentScore
	if err := tx.Where("enrollment_id IN ?", enrollmentIDs).Find(&allScores).Error; err != nil {
		return err
	}
	scoresByEnrollment := make(map[uuid.UUID][]models.StudentScore, len(enrollmentIDs))
	for _, s := range allScores {
		scoresByEnrollment[s.EnrollmentID] = append(scoresByEnrollment[s.EnrollmentID], s)
	}

	var evals []models.StudentEvaluation
	if err := tx.Where("enrollment_id IN ?", enrollmentIDs).Find(&evals).Error; err != nil {
		return err
	}
	evalMap := make(map[uuid.UUID]*models.StudentEvaluation, len(evals))
	for i := range evals {
		evalMap[evals[i].EnrollmentID] = &evals[i]
	}

	criteria := LoadCurrentAssessmentCriteria()
	now := time.Now()
	for _, enrollmentID := range enrollmentIDs {
		eval, exists := evalMap[enrollmentID]
		if !exists {
			continue
		}

		var totalScore float64
		for _, s := range scoresByEnrollment[enrollmentID] {
			if s.IsAbsent {
				continue
			}
			if col, ok := colMap[s.ScoreColumnID]; ok && col.MaxScore > 0 {
				totalScore += (s.Score / col.MaxScore) * col.Weight
			} else {
				totalScore += s.Score
			}
		}
		totalScore = math.Round(totalScore*100) / 100

		eval.TotalScore = totalScore
		if eval.AttendancePercentage < 80.0 {
			eval.SpecialGrade = "มส"
			eval.Grade = "0"
		} else if eval.SpecialGrade == "มส" {
			eval.SpecialGrade = ""
			eval.Grade = CalculateStandardGrade(totalScore)
		} else if eval.SpecialGrade == "ร" || eval.SpecialGrade == "มผ" {
			eval.Grade = "0"
		} else if eval.SpecialGrade == "ผ" {
			eval.Grade = "ผ"
		} else {
			eval.Grade = CalculateStandardGrade(totalScore)
		}

		if !eval.IsOverridden {
			applyAuto3DToEvaluation(eval, criteria)
		}
		eval.UpdatedAt = now
		if err := tx.Save(eval).Error; err != nil {
			return err
		}
	}
	return nil
}
