package handlers

import (
	"encoding/json"
	"fmt"
	"log"
	"mime/multipart"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/models"
	"newtea-backend/internal/services"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func getCourseUploadDir(courseID uuid.UUID) string {
	base := strings.TrimSpace(os.Getenv("UPLOAD_DIR"))
	if base == "" {
		base = "uploads"
	}
	return filepath.Join(base, "courses", courseID.String())
}

// CourseTeacherInput represents teacher assignment input
type CourseTeacherInput struct {
	UserID            string   `json:"userId"`
	IsPrimary         bool     `json:"isPrimary"`
	AssignedRooms     []string `json:"assignedRooms"`
	AutoAdjustPrimary bool     `json:"autoAdjustPrimary"`
}

// CreateCourseInput defines payload for creating a new course
type CreateCourseInput struct {
	TermID          string               `json:"termId"`
	CourseCode      string               `json:"courseCode"`
	CourseName      string               `json:"courseName"`
	Credits         float64              `json:"credits"`
	TotalHours      int                  `json:"totalHours"`
	CourseType      string               `json:"courseType"` // BASIC, ADDITIONAL
	Department      string               `json:"department"`
	Description     string               `json:"description"`
	TargetGroupType string               `json:"targetGroupType"` // ALL_ROOMS, SPECIFIC_ROOMS, LANGUAGE_GROUP, ELECTIVE_GROUP
	TargetRooms     []string             `json:"targetRooms"`
	TargetSubgroup  string               `json:"targetSubgroup"` // e.g. "ญี่ปุ่น" or "ทัศนศิลป์"
	Teachers        []CourseTeacherInput `json:"teachers"`
}

// resolveCourseListScope returns the maximum list scope allowed for the user:
// "school" (SUPER_ADMIN/ADMIN/ACADEMIC), "department" (DEPT_HEAD with department), or "none".
func resolveCourseListScope(user *models.User) string {
	if user == nil {
		return "none"
	}
	if middleware.IsAcademicOrAbove(user) {
		return "school"
	}
	if strings.EqualFold(user.Role, "DEPT_HEAD") && strings.TrimSpace(user.Department) != "" {
		return "department"
	}
	return "none"
}

// canManageCourseTeachers returns true if the user can add/remove/configure co-teachers on the course.
// Matches middleware.RequireCoursePrimaryOrAdmin semantics.
func canManageCourseTeachers(user *models.User, course models.Course) bool {
	if user == nil {
		return false
	}
	if middleware.IsAcademicOrAbove(user) || course.CreatedByID == user.ID {
		return true
	}
	for _, t := range course.Teachers {
		if t.UserID == user.ID && t.IsPrimary {
			return true
		}
	}
	return false
}

// CoTeacherCandidateDTO exposes minimal staff directory fields for co-teacher assignment
type CoTeacherCandidateDTO struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Email      string `json:"email"`
	Department string `json:"department,omitempty"`
}

// buildCoTeacherCandidates filters out placeholder/invalid accounts and prioritizes teachers in courseDepartment.
func buildCoTeacherCandidates(users []models.User, courseDepartment string) []CoTeacherCandidateDTO {
	candidates := make([]CoTeacherCandidateDTO, 0, len(users))
	trimmedDept := strings.TrimSpace(courseDepartment)
	for _, u := range users {
		id := strings.TrimSpace(u.ID)
		name := strings.TrimSpace(u.Name)
		email := strings.TrimSpace(u.Email)
		if id == "" || name == "" || services.IsPlaceholderEmail(email) {
			continue
		}
		candidates = append(candidates, CoTeacherCandidateDTO{
			ID:         id,
			Name:       name,
			Email:      email,
			Department: strings.TrimSpace(u.Department),
		})
	}
	if trimmedDept != "" {
		sort.SliceStable(candidates, func(i, j int) bool {
			iSame := candidates[i].Department == trimmedDept
			jSame := candidates[j].Department == trimmedDept
			if iSame != jSame {
				return iSame
			}
			return false
		})
	}
	return candidates
}

// GetCourses lists courses with filter options
func GetCourses(c *fiber.Ctx) error {
	termID := c.Query("term_id")
	department := c.Query("department")
	teacherID := c.Query("teacher_id")
	search := strings.TrimSpace(c.Query("search"))
	scope := strings.ToLower(strings.TrimSpace(c.Query("scope")))

	currentUser := middleware.GetCurrentUser(c)

	var resolvedTermID uuid.UUID
	if termID != "" {
		if tUUID, err := uuid.Parse(termID); err == nil {
			resolvedTermID = tUUID
		}
	} else {
		// Default to active term if no term specified
		var activeTerm models.AcademicTerm
		if err := database.DB.Where("is_active = ?", true).First(&activeTerm).Error; err == nil {
			resolvedTermID = activeTerm.ID
		}
	}

	query := database.DB.Model(&models.Course{}).
		Preload("Term").
		Preload("Teachers.User").
		Preload("ScoreColumns", func(db *gorm.DB) *gorm.DB {
			return db.Order("sequence asc")
		}).
		Preload("Verifications", func(db *gorm.DB) *gorm.DB {
			return db.Order("round asc")
		})

	if resolvedTermID != uuid.Nil {
		query = query.Where("term_id = ?", resolvedTermID)
	}

	if department != "" {
		query = query.Where("department = ?", department)
	}

	if teacherID != "" {
		query = query.Joins("JOIN course_teachers ON course_teachers.course_id = courses.id").
			Where("course_teachers.user_id = ?", teacherID)
	}

	if search != "" {
		searchPattern := "%" + escapeLikeWildcards(search) + "%"
		query = query.Where("course_code ILIKE ? OR course_name ILIKE ?", searchPattern, searchPattern)
	}

	// Scoping logic:
	// - scope == "my": filter to only courses created by or taught by current user
	// - scope == "all": permitted only for SUPER_ADMIN, ADMIN, ACADEMIC ("school")
	//   or DEPT_HEAD with department ("department"); TEACHER/ADVISOR forced to "my"
	allScopeMode := resolveCourseListScope(currentUser)
	canViewAll := allScopeMode != "none"

	if currentUser == nil {
		query = query.Where("1 = 0")
	} else if scope == "all" && allScopeMode == "school" {
		// Allowed to see all courses
	} else if scope == "all" && allScopeMode == "department" {
		query = query.Where("courses.department = ?", currentUser.Department)
	} else {
		query = query.Where(
			"courses.created_by_id = ? OR courses.id IN (SELECT course_id FROM course_teachers WHERE user_id = ?)",
			currentUser.ID, currentUser.ID,
		)
	}

	var courses []models.Course
	if err := query.Order("course_code asc").Find(&courses).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายการรายวิชาได้", err)
	}

	// Calculate counts for badges scoped strictly to what the user is permitted to see
	var myCount int64 = 0
	var allCount int64 = 0
	if resolvedTermID != uuid.Nil {
		if allScopeMode == "school" {
			database.DB.Model(&models.Course{}).Where("term_id = ?", resolvedTermID).Count(&allCount)
		} else if allScopeMode == "department" && currentUser != nil {
			database.DB.Model(&models.Course{}).
				Where("term_id = ? AND department = ?", resolvedTermID, currentUser.Department).
				Count(&allCount)
		}
		if currentUser != nil {
			database.DB.Model(&models.Course{}).
				Where("term_id = ? AND (created_by_id = ? OR id IN (SELECT course_id FROM course_teachers WHERE user_id = ?))",
					resolvedTermID, currentUser.ID, currentUser.ID).
				Count(&myCount)
		}
	}

	// Batch load enrolled counts and rooms to eliminate N+1 queries
	courseIDs := make([]uuid.UUID, len(courses))
	for i, cItem := range courses {
		courseIDs[i] = cItem.ID
	}

	countMap := make(map[uuid.UUID]int, len(courses))
	roomsMap := make(map[uuid.UUID][]string, len(courses))
	if len(courseIDs) > 0 {
		type countRow struct {
			CourseID uuid.UUID
			Cnt      int
		}
		var countRows []countRow
		database.DB.Model(&models.CourseEnrollment{}).
			Select("course_id, COUNT(*) as cnt").
			Where("course_id IN ? AND status = ?", courseIDs, "ENROLLED").
			Group("course_id").
			Scan(&countRows)
		for _, r := range countRows {
			countMap[r.CourseID] = r.Cnt
		}

		type roomRow struct {
			CourseID uuid.UUID
			RoomID   string
		}
		var roomRows []roomRow
		if err := database.DB.Model(&models.CourseEnrollment{}).
			Select("course_id, room_id").
			Where("course_id IN ? AND status = ?", courseIDs, "ENROLLED").
			Group("course_id, room_id").
			Scan(&roomRows).Error; err != nil {
			log.Printf("[WARN] GetCourses room query failed: %v", err)
		}
		for _, r := range roomRows {
			roomsMap[r.CourseID] = append(roomsMap[r.CourseID], r.RoomID)
		}
	}

	// Prepare summary list with student counts and ownership flags
	type CourseSummaryDTO struct {
		models.Course
		EnrolledCount     int      `json:"enrolledCount"`
		Rooms             []string `json:"rooms"`
		IsOwner           bool     `json:"isOwner"`
		IsTeacher         bool     `json:"isTeacher"`
		CanEdit           bool     `json:"canEdit"`
		CanManageTeachers bool     `json:"canManageTeachers"`
	}

	summaries := make([]CourseSummaryDTO, len(courses))
	for i, course := range courses {
		enrolledCount := countMap[course.ID]
		rooms := resolveCourseRooms(roomsMap[course.ID], course.TargetRooms)

		// Calculate user permissions for this course
		isOwner := false
		isTeacher := false
		if currentUser != nil {
			if middleware.IsAdminOrAbove(currentUser) || currentUser.ID == course.CreatedByID {
				isOwner = true
			}
			for _, t := range course.Teachers {
				if t.UserID == currentUser.ID {
					isTeacher = true
					break
				}
			}
			if isOwner {
				isTeacher = true
			}
		}

		canEdit := isOwner || isTeacher || middleware.IsAcademicOrAbove(currentUser)
		canManageTeachers := canManageCourseTeachers(currentUser, course)

		summaries[i] = CourseSummaryDTO{
			Course:            course,
			EnrolledCount:     enrolledCount,
			Rooms:             rooms,
			IsOwner:           isOwner,
			IsTeacher:         isTeacher,
			CanEdit:           canEdit,
			CanManageTeachers: canManageTeachers,
		}
	}

	return c.JSON(fiber.Map{
		"total":        len(summaries),
		"courses":      summaries,
		"myCount":      myCount,
		"allCount":     allCount,
		"canViewAll":   canViewAll,
		"allScopeMode": allScopeMode,
	})
}

// GetCourseByID retrieves course details
func GetCourseByID(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	// Ensure 3 verification rounds exist
	_, _ = EnsureVerificationsExist(database.DB, courseID)

	var course models.Course
	err = database.DB.
		Preload("Term").
		Preload("Teachers.User").
		Preload("ScoreColumns", func(db *gorm.DB) *gorm.DB {
			return db.Order("sequence asc")
		}).
		Preload("Verifications", func(db *gorm.DB) *gorm.DB {
			return db.Order("round asc")
		}).
		Where("id = ?", courseID).
		First(&course).Error

	if err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	var enrolledCount int64
	database.DB.Model(&models.CourseEnrollment{}).Where("course_id = ? AND status = ?", course.ID, "ENROLLED").Count(&enrolledCount)

	var rooms []string
	database.DB.Model(&models.CourseEnrollment{}).
		Where("course_id = ? AND status = ?", course.ID, "ENROLLED").
		Group("room_id").
		Order("SPLIT_PART(room_id, '.', 1)::int asc, SPLIT_PART(room_id, '.', 2)::int asc").
		Pluck("room_id", &rooms)

	if len(rooms) == 0 && course.TargetRooms != "" {
		_ = json.Unmarshal([]byte(course.TargetRooms), &rooms)
	}

	return c.JSON(fiber.Map{
		"course":        course,
		"enrolledCount": enrolledCount,
		"rooms":         rooms,
	})
}

// CreateCourse creates a course, auto-enrolls students, sets up default score columns and 3D milestones
func CreateCourse(c *fiber.Ctx) error {
	var input CreateCourseInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	input.CourseCode = strings.TrimSpace(input.CourseCode)
	input.CourseName = strings.TrimSpace(input.CourseName)
	if input.CourseCode == "" || input.CourseName == "" {
		return c.Status(400).JSON(fiber.Map{"error": "รหัสวิชาและชื่อวิชาจำเป็นต้องระบุ"})
	}

	// 1. Resolve Term
	var termID uuid.UUID
	if strings.TrimSpace(input.TermID) != "" {
		tUUID, err := uuid.Parse(strings.TrimSpace(input.TermID))
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"error": "รหัสปีการศึกษา (termId) ไม่ถูกต้อง"})
		}
		termID = tUUID
	}
	if termID == uuid.Nil {
		var activeTerm models.AcademicTerm
		if err := database.DB.Where("is_active = ?", true).First(&activeTerm).Error; err == nil {
			termID = activeTerm.ID
		} else {
			// Find any term
			var anyTerm models.AcademicTerm
			if err := database.DB.Order("year desc, semester desc").First(&anyTerm).Error; err == nil {
				termID = anyTerm.ID
			} else {
				return c.Status(400).JSON(fiber.Map{"error": "ไม่พบข้อมูลปีการศึกษาในระบบ กรุณาสร้างปีการศึกษาก่อน"})
			}
		}
	}

	// 2. Resolve Creator User (fail-closed)
	currentUser := middleware.GetCurrentUser(c)
	if currentUser == nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}
	creatorID := currentUser.ID

	if input.TargetGroupType == "" {
		input.TargetGroupType = "ALL_ROOMS"
	}
	if input.TargetGroupType == "SPECIFIC_ROOMS" && len(input.TargetRooms) == 0 {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาเลือกห้องเรียนอย่างน้อย 1 ห้องสำหรับรายวิชาแบบเลือกห้อง"})
	}
	if (input.TargetGroupType == "LANGUAGE_GROUP" || input.TargetGroupType == "ELECTIVE_GROUP") && strings.TrimSpace(input.TargetSubgroup) == "" {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุกลุ่มภาษาหรือกลุ่มวิชาเลือก"})
	}

	if input.Credits <= 0 {
		input.Credits = 1.0
	}
	if input.TotalHours <= 0 {
		input.TotalHours = int(input.Credits * 40)
	}
	if input.CourseType == "" {
		input.CourseType = "BASIC"
	}
	if input.TargetGroupType == "" {
		input.TargetGroupType = "ALL_ROOMS"
	}

	// Target Rooms JSON
	targetRoomsJSON, _ := json.Marshal(input.TargetRooms)

	tx := database.DB.Begin()

	// 3. Create Course
	maxP1 := float64(input.TotalHours) / 2.0
	maxP2 := float64(input.TotalHours) - maxP1

	course := models.Course{
		ID:                   uuid.New(),
		TermID:               termID,
		CourseCode:           input.CourseCode,
		CourseName:           input.CourseName,
		Credits:              input.Credits,
		TotalHours:           input.TotalHours,
		AttendanceMaxPeriod1: maxP1,
		AttendanceMaxPeriod2: maxP2,
		CourseType:           input.CourseType,
		Department:           input.Department,
		Description:          input.Description,
		DescriptionFiles:     "[]",
		StructureData:        "",
		StructureFiles:       "[]",
		TargetGroupType:      input.TargetGroupType,
		TargetRooms:          string(targetRoomsJSON),
		TargetSubgroup:       input.TargetSubgroup,
		CreatedByID:          creatorID,
	}

	if err := tx.Create(&course).Error; err != nil {
		tx.Rollback()
		return internalError(c, 500, "ไม่สามารถสร้างรายวิชาได้", err)
	}

	// 4. Create Course Teachers
	if len(input.Teachers) > 0 {
		for _, tInput := range input.Teachers {
			assignedRoomsJSON, _ := json.Marshal(tInput.AssignedRooms)
			ct := models.CourseTeacher{
				ID:            uuid.New(),
				CourseID:      course.ID,
				UserID:        tInput.UserID,
				IsPrimary:     tInput.IsPrimary,
				AssignedRooms: string(assignedRoomsJSON),
			}
			if err := tx.Create(&ct).Error; err != nil {
				tx.Rollback()
				return internalError(c, 500, "ไม่สามารถมอบหมายครูผู้สอนได้", err)
			}
		}
	} else {
		// Assign creator as primary teacher
		ct := models.CourseTeacher{
			ID:            uuid.New(),
			CourseID:      course.ID,
			UserID:        creatorID,
			IsPrimary:     true,
			AssignedRooms: "[]",
		}
		if err := tx.Create(&ct).Error; err != nil {
			tx.Rollback()
			return internalError(c, 500, "ไม่สามารถมอบหมายครูผู้สอนหลักได้", err)
		}
	}

	// 5. Query matching active students for Auto-Enrollment
	studentQuery := tx.Model(&models.Student{}).Where("status = ?", "ACTIVE")

	if len(input.TargetRooms) > 0 {
		studentQuery = studentQuery.Where("room_id IN (?)", input.TargetRooms)
	}

	switch input.TargetGroupType {
	case "LANGUAGE_GROUP":
		if input.TargetSubgroup != "" {
			studentQuery = studentQuery.Where("language_group = ?", input.TargetSubgroup)
		}
	case "ELECTIVE_GROUP":
		if input.TargetSubgroup != "" {
			studentQuery = studentQuery.Where("elective_group = ?", input.TargetSubgroup)
		}
	}

	var matchedStudents []models.Student
	if err := studentQuery.Find(&matchedStudents).Error; err != nil {
		tx.Rollback()
		return internalError(c, 500, "ไม่สามารถค้นหารายชื่อนักเรียนที่เข้าเงื่อนไขได้", err)
	}
	services.SortStudentsBySGS(matchedStudents)

	// 6. Create Enrollments and Initial Evaluations in batches
	enrollmentsBatch := make([]models.CourseEnrollment, 0, len(matchedStudents))
	evaluationsBatch := make([]models.StudentEvaluation, 0, len(matchedStudents))
	for _, s := range matchedStudents {
		enrollID := uuid.New()
		enrollmentsBatch = append(enrollmentsBatch, models.CourseEnrollment{
			ID:        enrollID,
			CourseID:  course.ID,
			StudentID: s.ID,
			RoomID:    s.RoomID,
			SeatNo:    s.SeatNo,
			Status:    "ENROLLED",
		})
		evaluationsBatch = append(evaluationsBatch, models.StudentEvaluation{
			ID:                     uuid.New(),
			EnrollmentID:           enrollID,
			AttendanceHoursPeriod1: maxP1,
			AttendanceHoursPeriod2: maxP2,
			AttendanceHours:        course.TotalHours,
			AttendancePercentage:   100.0,
			TotalScore:             0.0,
			Grade:                  "0",
			DesirableSubscores:     "[]",
			DesirableGrade:         3,
			ReadingSubscores:       "[]",
			ReadingGrade:           3,
			CompetencySubscores:    "[]",
			CompetencyGrade:        3,
			IsOverridden:           false,
		})
	}
	if len(enrollmentsBatch) > 0 {
		if err := tx.CreateInBatches(&enrollmentsBatch, 200).Error; err != nil {
			tx.Rollback()
			return internalError(c, 500, "ไม่สามารถลงทะเบียนนักเรียนเข้าสู่รายวิชาได้", err)
		}
		if err := tx.CreateInBatches(&evaluationsBatch, 200).Error; err != nil {
			tx.Rollback()
			return internalError(c, 500, "ไม่สามารถสร้างข้อมูลผลประเมินเริ่มต้นได้", err)
		}
	}

	// 7. Create Standard Default Score Columns (Total Weight = 100: 10+10+10 / 20 / 10+10+10 / 20)
	defaultColumns := GetDefaultScoreColumns(course.ID)
	if len(defaultColumns) > 0 {
		if err := tx.Create(&defaultColumns).Error; err != nil {
			tx.Rollback()
			return internalError(c, 500, "ไม่สามารถสร้างช่องคะแนนเริ่มต้นได้", err)
		}
	}

	// 8. Create Course Verification 3 Rounds
	for round := 1; round <= 3; round++ {
		ver := models.CourseVerification{
			ID:               uuid.New(),
			CourseID:         course.ID,
			Round:            round,
			TeacherSubmitted: false,
			SGSTransferred:   false,
			DeptHeadStatus:   "PENDING",
			AcademicStatus:   "PENDING",
		}
		if err := tx.Create(&ver).Error; err != nil {
			tx.Rollback()
			return internalError(c, 500, "ไม่สามารถสร้างรอบการตรวจรับรองได้", err)
		}
	}

	if err := tx.Commit().Error; err != nil {
		return internalError(c, 500, "ไม่สามารถยืนยันการสร้างรายวิชาได้", err)
	}

	// Preload and return course
	var result models.Course
	database.DB.
		Preload("Term").
		Preload("Teachers.User").
		Preload("ScoreColumns", func(db *gorm.DB) *gorm.DB {
			return db.Order("sequence asc")
		}).
		First(&result, course.ID)

	return c.Status(201).JSON(fiber.Map{
		"message":       fmt.Sprintf("สร้างรายวิชา %s สำเร็จ และดึงนักเรียนเข้าห้องเรียนจำนวน %d คน", course.CourseCode, len(matchedStudents)),
		"course":        result,
		"enrolledCount": len(matchedStudents),
	})
}

// UpdateCourse updates course metadata
func UpdateCourse(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var course models.Course
	user := middleware.GetCurrentUser(c)

	type UpdateCourseInput struct {
		CourseCode           string   `json:"courseCode"`
		CourseName           string   `json:"courseName"`
		Credits              float64  `json:"credits"`
		TotalHours           int      `json:"totalHours"`
		CourseType           string   `json:"courseType"`
		Department           string   `json:"department"`
		Description          *string  `json:"description"`
		StructureData        *string  `json:"structureData"`
		AttendanceMaxPeriod1 *float64 `json:"attendanceMaxPeriod1"`
		AttendanceMaxPeriod2 *float64 `json:"attendanceMaxPeriod2"`
	}

	var input UpdateCourseInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&course, courseID).Error; err != nil {
			return fiber.NewError(404, "Course not found")
		}

		if IsRoundLockedTx(tx, courseID, 3, user) {
			return fiber.NewError(403, "ไม่สามารถแก้ไขข้อมูลรายวิชาได้ เนื่องจากระยะที่ 3 ส่งตรวจหรืออนุมัติแล้ว")
		}

		if input.CourseCode != "" {
			course.CourseCode = strings.TrimSpace(input.CourseCode)
		}
		if input.CourseName != "" {
			course.CourseName = strings.TrimSpace(input.CourseName)
		}
		if input.Credits > 0 {
			course.Credits = input.Credits
		}
		if input.TotalHours > 0 {
			course.TotalHours = input.TotalHours
		}
		if input.CourseType != "" {
			course.CourseType = input.CourseType
		}
		if input.Department != "" && middleware.IsAcademicOrAbove(user) {
			course.Department = input.Department
		}
		if input.Description != nil {
			course.Description = strings.TrimSpace(*input.Description)
		}
		if input.StructureData != nil {
			course.StructureData = strings.TrimSpace(*input.StructureData)
		}

		attChanged := false
		oldMaxP1 := course.AttendanceMaxPeriod1
		oldMaxP2 := course.AttendanceMaxPeriod2
		if input.AttendanceMaxPeriod1 != nil && *input.AttendanceMaxPeriod1 >= 0 && *input.AttendanceMaxPeriod1 != course.AttendanceMaxPeriod1 {
			course.AttendanceMaxPeriod1 = *input.AttendanceMaxPeriod1
			attChanged = true
		}
		if input.AttendanceMaxPeriod2 != nil && *input.AttendanceMaxPeriod2 >= 0 && *input.AttendanceMaxPeriod2 != course.AttendanceMaxPeriod2 {
			course.AttendanceMaxPeriod2 = *input.AttendanceMaxPeriod2
			attChanged = true
		}

		if course.TargetRooms == "" {
			course.TargetRooms = "[]"
		}
		if course.DescriptionFiles == "" {
			course.DescriptionFiles = "[]"
		}
		if course.StructureFiles == "" {
			course.StructureFiles = "[]"
		}

		if err := tx.Save(&course).Error; err != nil {
			return err
		}

		if attChanged {
			var enrollments []models.CourseEnrollment
			if err := tx.Preload("Evaluation").Where("course_id = ?", courseID).Find(&enrollments).Error; err != nil {
				return err
			}
			for _, en := range enrollments {
				if en.Evaluation == nil {
					continue
				}
				eval := en.Evaluation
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
				eval.AttendanceHours = int(eval.AttendanceHoursPeriod1 + eval.AttendanceHoursPeriod2)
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
		return internalError(c, 500, "ไม่สามารถแก้ไขข้อมูลรายวิชาได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message": "แก้ไขข้อมูลรายวิชาสำเร็จ",
		"course":  course,
	})
}

// DeleteCourse deletes a course and all related data
func DeleteCourse(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var course models.Course
	if err := database.DB.First(&course, courseID).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	user := middleware.GetCurrentUser(c)
	if !middleware.IsAcademicOrAbove(user) {
		var vers []models.CourseVerification
		if err := database.DB.Where("course_id = ?", courseID).Find(&vers).Error; err == nil {
			for _, v := range vers {
				if v.SGSTransferred || strings.EqualFold(v.AcademicStatus, "APPROVED") || strings.EqualFold(v.DeptHeadStatus, "APPROVED") || v.TeacherSubmitted {
					return c.Status(403).JSON(fiber.Map{"error": "ไม่สามารถลบรายวิชาที่มีการส่งตรวจหรืออนุมัติคะแนนแล้ว"})
				}
			}
		}
	}

	// Cascade delete course atomically in transaction
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("DELETE FROM student_scores WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE course_id = ?)", courseID).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM student_evaluations WHERE enrollment_id IN (SELECT id FROM course_enrollments WHERE course_id = ?)", courseID).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM course_enrollments WHERE course_id = ?", courseID).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM score_columns WHERE course_id = ?", courseID).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM course_teachers WHERE course_id = ?", courseID).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM course_verifications WHERE course_id = ?", courseID).Error; err != nil {
			return err
		}
		return tx.Delete(&course).Error
	})
	if err != nil {
		return internalError(c, 500, "ไม่สามารถลบรายวิชาได้", err)
	}

	// Clean up physical upload directory for this course
	courseDir := filepath.Join(".", "uploads", "courses", courseID.String())
	if absDir, absErr := filepath.Abs(filepath.Clean(courseDir)); absErr == nil {
		if absBase, baseErr := filepath.Abs(filepath.Clean(filepath.Join(".", "uploads", "courses"))); baseErr == nil {
			if strings.HasPrefix(absDir, absBase+string(os.PathSeparator)) {
				_ = os.RemoveAll(absDir)
			}
		}
	}

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("ลบรายวิชา %s เรียบร้อยแล้ว", course.CourseCode),
	})
}

// GetCoTeacherCandidates lists eligible staff accounts for adding co-teachers to a course
func GetCoTeacherCandidates(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var course models.Course
	if err := database.DB.Select("id, department").First(&course, courseID).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	var users []models.User
	if err := database.DB.Select("id, name, email, department").Order("name asc").Find(&users).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายชื่อครูผู้สอนได้", err)
	}

	candidates := buildCoTeacherCandidates(users, course.Department)
	return c.JSON(fiber.Map{
		"teachers":         candidates,
		"total":            len(candidates),
		"courseDepartment": course.Department,
	})
}

// AddCoTeacher adds a co-teacher to a course
func AddCoTeacher(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var input CourseTeacherInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if input.UserID == "" {
		return c.Status(400).JSON(fiber.Map{"error": "UserID is required"})
	}

	var user models.User
	if err := database.DB.Where("id = ?", input.UserID).First(&user).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Teacher user not found"})
	}

	var resultCT models.CourseTeacher
	isUpdated := false

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		var existing models.CourseTeacher
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND user_id = ?", courseID, input.UserID).First(&existing).Error; err == nil {
			assignedRoomsJSON, _ := json.Marshal(input.AssignedRooms)
			existing.AssignedRooms = string(assignedRoomsJSON)
			if input.IsPrimary {
				existing.IsPrimary = true
			}
			if err := tx.Save(&existing).Error; err != nil {
				return err
			}
			if input.AutoAdjustPrimary && !existing.IsPrimary {
				if err := adjustPrimaryTeacherRoomsTx(tx, courseID); err != nil {
					return err
				}
			}
			isUpdated = true
			return tx.Preload("User").First(&resultCT, existing.ID).Error
		}

		assignedRoomsJSON, _ := json.Marshal(input.AssignedRooms)
		ct := models.CourseTeacher{
			ID:            uuid.New(),
			CourseID:      courseID,
			UserID:        input.UserID,
			IsPrimary:     input.IsPrimary,
			AssignedRooms: string(assignedRoomsJSON),
		}
		if err := tx.Create(&ct).Error; err != nil {
			return err
		}
		if input.AutoAdjustPrimary && !input.IsPrimary {
			if err := adjustPrimaryTeacherRoomsTx(tx, courseID); err != nil {
				return err
			}
		}
		return tx.Preload("User").First(&resultCT, ct.ID).Error
	})
	if txErr != nil {
		return internalError(c, 500, "ไม่สามารถมอบหมายครูผู้สอนร่วมได้", txErr)
	}

	if isUpdated {
		return c.JSON(fiber.Map{
			"message": "อัปเดตข้อมูลครูร่วมสอนสำเร็จ",
			"teacher": resultCT,
		})
	}
	return c.Status(201).JSON(fiber.Map{
		"message": fmt.Sprintf("เพิ่มครูร่วมสอน %s สำเร็จ", user.Name),
		"teacher": resultCT,
	})
}

// adjustPrimaryTeacherRoomsTx calculates and assigns remaining rooms to the primary teacher inside a transaction
func adjustPrimaryTeacherRoomsTx(tx *gorm.DB, courseID uuid.UUID) error {
	var allRooms []string
	if err := tx.Model(&models.CourseEnrollment{}).
		Where("course_id = ?", courseID).
		Group("room_id").
		Order("SPLIT_PART(room_id, '.', 1)::int asc, SPLIT_PART(room_id, '.', 2)::int asc").
		Pluck("room_id", &allRooms).Error; err != nil {
		return err
	}

	if len(allRooms) == 0 {
		var course models.Course
		if err := tx.First(&course, courseID).Error; err == nil && course.TargetRooms != "" {
			_ = json.Unmarshal([]byte(course.TargetRooms), &allRooms)
		}
	}

	var coTeachers []models.CourseTeacher
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND is_primary = false", courseID).Find(&coTeachers).Error; err != nil {
		return err
	}

	takenRoomsMap := make(map[string]bool)
	hasSpecificCoRooms := false
	for _, ct := range coTeachers {
		var rooms []string
		if err := json.Unmarshal([]byte(ct.AssignedRooms), &rooms); err == nil && len(rooms) > 0 {
			hasSpecificCoRooms = true
			for _, r := range rooms {
				takenRoomsMap[r] = true
			}
		}
	}

	var remainingRooms []string
	if hasSpecificCoRooms {
		for _, r := range allRooms {
			if !takenRoomsMap[r] {
				remainingRooms = append(remainingRooms, r)
			}
		}
	} else {
		remainingRooms = allRooms
	}

	var primary models.CourseTeacher
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND is_primary = true", courseID).First(&primary).Error; err == nil {
		remJSON, _ := json.Marshal(remainingRooms)
		primary.AssignedRooms = string(remJSON)
		return tx.Save(&primary).Error
	}
	return nil
}

// UpdateCourseTeacherRooms updates rooms assigned to a specific course teacher
func UpdateCourseTeacherRooms(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	teacherID := c.Params("teacherId")
	ctID, err := uuid.Parse(teacherID)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid teacher assignment id"})
	}

	var input struct {
		AssignedRooms []string `json:"assignedRooms"`
		IsPrimary     *bool    `json:"isPrimary,omitempty"`
	}
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var ct models.CourseTeacher
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND course_id = ?", ctID, courseID).First(&ct).Error; err != nil {
			return fiber.NewError(404, "Teacher assignment not found")
		}

		assignedRoomsJSON, _ := json.Marshal(input.AssignedRooms)
		ct.AssignedRooms = string(assignedRoomsJSON)
		if input.IsPrimary != nil {
			ct.IsPrimary = *input.IsPrimary
		}

		if err := tx.Save(&ct).Error; err != nil {
			return err
		}
		if !ct.IsPrimary {
			if err := adjustPrimaryTeacherRoomsTx(tx, courseID); err != nil {
				return err
			}
		}
		return tx.Preload("User").First(&ct, ct.ID).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถอัปเดตห้องเรียนของครูผู้สอนได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message": "อัปเดตห้องที่รับผิดชอบสำเร็จ",
		"teacher": ct,
	})
}

// RemoveCoTeacher removes a teacher from a course
func RemoveCoTeacher(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	teacherID := c.Params("teacherId")
	ctID, err := uuid.Parse(teacherID)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid teacher assignment id"})
	}

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		var ct models.CourseTeacher
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND course_id = ?", ctID, courseID).First(&ct).Error; err != nil {
			return fiber.NewError(404, "Teacher assignment not found")
		}

		if ct.IsPrimary {
			return fiber.NewError(400, "ไม่สามารถลบครูผู้สอนหลักออกได้ กรุณาโอนสิทธิ์ครูหลักให้ครูท่านอื่นก่อน")
		}

		if err := tx.Delete(&ct).Error; err != nil {
			return err
		}
		return adjustPrimaryTeacherRoomsTx(tx, courseID)
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถลบครูผู้สอนร่วมได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message": "ถอนครูร่วมสอนออกจากรายวิชาเรียบร้อยแล้ว",
	})
}

// GetDefaultScoreColumns returns standard 8 score columns:
// ก่อนกลางภาค 10+10+10, กลางภาค 20, หลังกลางภาค 10+10+10, ปลายภาค 20
func GetDefaultScoreColumns(courseID uuid.UUID) []models.ScoreColumn {
	return []models.ScoreColumn{
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "ก่อนกลางภาค 1",
			MaxScore:   10.0,
			Weight:     10.0,
			PeriodType: 1, // ก่อนกลางภาค
			Sequence:   1,
		},
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "ก่อนกลางภาค 2",
			MaxScore:   10.0,
			Weight:     10.0,
			PeriodType: 1,
			Sequence:   2,
		},
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "ก่อนกลางภาค 3",
			MaxScore:   10.0,
			Weight:     10.0,
			PeriodType: 1,
			Sequence:   3,
		},
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "สอบกลางภาค",
			MaxScore:   20.0,
			Weight:     20.0,
			PeriodType: 2, // กลางภาค
			Sequence:   4,
		},
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "หลังกลางภาค 1",
			MaxScore:   10.0,
			Weight:     10.0,
			PeriodType: 3, // หลังกลางภาค
			Sequence:   5,
		},
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "หลังกลางภาค 2",
			MaxScore:   10.0,
			Weight:     10.0,
			PeriodType: 3,
			Sequence:   6,
		},
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "หลังกลางภาค 3",
			MaxScore:   10.0,
			Weight:     10.0,
			PeriodType: 3,
			Sequence:   7,
		},
		{
			ID:         uuid.New(),
			CourseID:   courseID,
			Name:       "สอบปลายภาค",
			MaxScore:   20.0,
			Weight:     20.0,
			PeriodType: 4, // ปลายภาค
			Sequence:   8,
		},
	}
}

// CourseAttachmentItem represents a single attached file
type CourseAttachmentItem struct {
	URL    string `json:"url"`
	Type   string `json:"type"` // "pdf" or "image"
	Name   string `json:"name"`
	RoomID string `json:"roomId,omitempty"` // "ALL", "4.1", "4.2", etc.
}

// UploadCourseAttachment handles uploading PDF/image attachments for description, structure, attendance, or sgs
func UploadCourseAttachment(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course ID"})
	}

	user := middleware.GetCurrentUser(c)
	attachType := strings.ToLower(strings.TrimSpace(c.FormValue("type"))) // "description", "structure", "attendance", "sgs"
	if attachType != "description" && attachType != "structure" && attachType != "attendance" && attachType != "sgs" {
		return c.Status(400).JSON(fiber.Map{"error": "Type must be either 'description', 'structure', 'attendance', or 'sgs'"})
	}

	roomID := strings.TrimSpace(c.FormValue("roomId"))
	if roomID == "" {
		roomID = "ALL"
	}

	// Gather uploaded files: support both "files" (multiple) and "file" (single)
	var uploadHeaders []*multipart.FileHeader
	form, formErr := c.MultipartForm()
	if formErr == nil && form != nil {
		if files, ok := form.File["files"]; ok && len(files) > 0 {
			uploadHeaders = append(uploadHeaders, files...)
		} else if files, ok := form.File["file"]; ok && len(files) > 0 {
			uploadHeaders = append(uploadHeaders, files...)
		}
	} else {
		singleFile, singleErr := c.FormFile("file")
		if singleErr == nil && singleFile != nil {
			uploadHeaders = append(uploadHeaders, singleFile)
		}
	}

	if len(uploadHeaders) == 0 {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาเลือกไฟล์แนบอย่างน้อย 1 ไฟล์"})
	}
	if len(uploadHeaders) > 10 {
		return c.Status(400).JSON(fiber.Map{"error": "อัปโหลดได้สูงสุดครั้งละ 10 ไฟล์"})
	}

	var roomIDs []string
	if formErr == nil && form != nil {
		if rids, ok := form.Value["roomIds"]; ok && len(rids) > 0 {
			roomIDs = rids
		} else if rids, ok := form.Value["roomIds[]"]; ok && len(rids) > 0 {
			roomIDs = rids
		}
	}

	// Validate extensions, sizes, magic bytes, and room permissions BEFORE writing
	allowedAttachExts := map[string]bool{
		".pdf":  true,
		".png":  true,
		".jpg":  true,
		".jpeg": true,
		".webp": true,
	}
	type stagedUpload struct {
		header   *multipart.FileHeader
		origName string
		ext      string
		kind     string
		roomID   string
		destName string
		destPath string
		relURL   string
	}
	courseDir := getCourseUploadDir(courseID)
	staged := make([]stagedUpload, 0, len(uploadHeaders))

	for idx, fileHeader := range uploadHeaders {
		origName := filepath.Base(fileHeader.Filename)
		ext := strings.ToLower(filepath.Ext(origName))
		fileKind := "image"
		if ext == ".pdf" {
			fileKind = "pdf"
			if fileHeader.Size > 20*1024*1024 {
				return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("ไฟล์ PDF '%s' มีขนาดเกิน 20MB", origName)})
			}
		} else if allowedAttachExts[ext] {
			if fileHeader.Size > 10*1024*1024 {
				return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("ไฟล์รูปภาพ '%s' มีขนาดเกิน 10MB", origName)})
			}
		} else {
			return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("ไม่รองรับไฟล์นามสกุล %s (อนุญาตเฉพาะ PDF, PNG, JPG, WEBP)", ext)})
		}

		if _, validMagic := detectUploadMagicBytes(fileHeader, allowedAttachExts); !validMagic {
			return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("เนื้อหาไฟล์ '%s' ไม่ตรงกับนามสกุลที่อนุญาต", origName)})
		}

		itemRoomID := roomID
		if idx < len(roomIDs) && strings.TrimSpace(roomIDs[idx]) != "" {
			itemRoomID = strings.TrimSpace(roomIDs[idx])
		}

		if (attachType == "attendance" || attachType == "sgs") && !middleware.IsAcademicOrAbove(user) {
			if itemRoomID == "ALL" {
				// Only primary/sole teacher may upload ALL-room attendance/sgs
				var teacherCount int64
				database.DB.Model(&models.CourseTeacher{}).Where("course_id = ?", courseID).Count(&teacherCount)
				if teacherCount > 1 {
					var ct models.CourseTeacher
					if err := database.DB.Where("course_id = ? AND user_id = ? AND is_primary = true", courseID, user.ID).First(&ct).Error; err != nil {
						return c.Status(403).JSON(fiber.Map{"error": "ครูร่วมสอนต้องอัปโหลดไฟล์แนบแยกเฉพาะห้องเรียนที่รับผิดชอบ"})
					}
				}
			} else {
				if allowed, errMsg := CheckTeacherRoomPermission(courseID, user, itemRoomID); !allowed {
					return c.Status(403).JSON(fiber.Map{"error": errMsg})
				}
			}
		}

		destFilename := fmt.Sprintf("%s_%s%s", attachType, uuid.New().String(), ext)
		staged = append(staged, stagedUpload{
			header:   fileHeader,
			origName: origName,
			ext:      ext,
			kind:     fileKind,
			roomID:   itemRoomID,
			destName: destFilename,
			destPath: filepath.Join(courseDir, destFilename),
			relURL:   fmt.Sprintf("/api/courses/%s/attachments/file?name=%s", courseID.String(), destFilename),
		})
	}

	if err := os.MkdirAll(courseDir, 0755); err != nil {
		return internalError(c, 500, "ไม่สามารถสร้างโฟลเดอร์จัดเก็บไฟล์ได้", err)
	}

	writtenPaths := make([]string, 0, len(staged))
	for _, s := range staged {
		if err := c.SaveFile(s.header, s.destPath); err != nil {
			for _, p := range writtenPaths {
				_ = os.Remove(p)
			}
			return internalError(c, 500, "ไม่สามารถบันทึกไฟล์แนบได้", err)
		}
		writtenPaths = append(writtenPaths, s.destPath)
	}

	var course models.Course
	var currentList []CourseAttachmentItem
	var filesToRemoveAfterCommit []string

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&course, courseID).Error; err != nil {
			return fiber.NewError(404, "Course not found")
		}
		if IsRoundLockedTx(tx, courseID, 3, user) {
			return fiber.NewError(403, "ไม่สามารถแก้ไขไฟล์แนบ ปพ.5 ได้ เนื่องจากระยะที่ 3 ส่งตรวจ อนุมัติ หรือโอนคะแนนเข้า SGS แล้ว")
		}

		var rawJSON string
		switch attachType {
		case "description":
			rawJSON = course.DescriptionFiles
		case "structure":
			rawJSON = course.StructureFiles
		case "attendance":
			rawJSON = course.AttendanceFiles
		case "sgs":
			rawJSON = course.SGSFiles
		}
		if rawJSON != "" && rawJSON != "[]" {
			_ = json.Unmarshal([]byte(rawJSON), &currentList)
		} else {
			legacyPath := course.DescriptionFilePath
			legacyType := course.DescriptionFileType
			if attachType == "structure" {
				legacyPath = course.StructureFilePath
				legacyType = course.StructureFileType
			}
			if legacyPath != "" {
				currentList = append(currentList, CourseAttachmentItem{
					URL:    legacyPath,
					Type:   legacyType,
					Name:   filepath.Base(legacyPath),
					RoomID: "ALL",
				})
			}
		}

		for _, s := range staged {
			if attachType == "attendance" || attachType == "sgs" {
				filtered := make([]CourseAttachmentItem, 0, len(currentList))
				for _, item := range currentList {
					if item.RoomID != s.roomID {
						filtered = append(filtered, item)
					} else if oldPath, ok := resolveSafeCourseFile(courseDir, item.URL); ok {
						filesToRemoveAfterCommit = append(filesToRemoveAfterCommit, oldPath)
					}
				}
				currentList = append(filtered, CourseAttachmentItem{
					URL:    s.relURL,
					Type:   s.kind,
					Name:   s.origName,
					RoomID: s.roomID,
				})
			} else if s.kind == "pdf" && len(staged) == 1 {
				for _, item := range currentList {
					if oldPath, ok := resolveSafeCourseFile(courseDir, item.URL); ok {
						filesToRemoveAfterCommit = append(filesToRemoveAfterCommit, oldPath)
					}
				}
				currentList = []CourseAttachmentItem{
					{
						URL:    s.relURL,
						Type:   s.kind,
						Name:   s.origName,
						RoomID: s.roomID,
					},
				}
			} else {
				currentList = append(currentList, CourseAttachmentItem{
					URL:    s.relURL,
					Type:   s.kind,
					Name:   s.origName,
					RoomID: s.roomID,
				})
			}
		}

		updatedJSONBytes, _ := json.Marshal(currentList)
		updatedJSON := string(updatedJSONBytes)
		updates := map[string]interface{}{}
		switch attachType {
		case "description":
			updates["description_files"] = updatedJSON
			course.DescriptionFiles = updatedJSON
			if len(currentList) > 0 {
				updates["description_file_path"] = currentList[0].URL
				updates["description_file_type"] = currentList[0].Type
				course.DescriptionFilePath = currentList[0].URL
				course.DescriptionFileType = currentList[0].Type
			}
		case "structure":
			updates["structure_files"] = updatedJSON
			course.StructureFiles = updatedJSON
			if len(currentList) > 0 {
				updates["structure_file_path"] = currentList[0].URL
				updates["structure_file_type"] = currentList[0].Type
				course.StructureFilePath = currentList[0].URL
				course.StructureFileType = currentList[0].Type
			}
		case "attendance":
			updates["attendance_files"] = updatedJSON
			course.AttendanceFiles = updatedJSON
		case "sgs":
			updates["sgs_files"] = updatedJSON
			course.SGSFiles = updatedJSON
		}

		return tx.Model(&models.Course{}).Where("id = ?", courseID).Updates(updates).Error
	})

	if txErr != nil {
		for _, p := range writtenPaths {
			_ = os.Remove(p)
		}
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถอัปเดตข้อมูลไฟล์แนบรายวิชาได้", txErr)
	}

	for _, oldPath := range filesToRemoveAfterCommit {
		_ = os.Remove(oldPath)
	}

	return c.JSON(fiber.Map{
		"message":  "อัปโหลดไฟล์แนบสำเร็จ",
		"type":     attachType,
		"roomId":   roomID,
		"files":    currentList,
		"filePath": course.DescriptionFilePath,
		"course":   course,
	})
}

// DeleteCourseAttachment removes an uploaded attachment (by fileUrl, by index, by roomId, or all)
func DeleteCourseAttachment(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course ID"})
	}

	user := middleware.GetCurrentUser(c)
	attachType := strings.ToLower(strings.TrimSpace(c.Params("type")))
	if attachType != "description" && attachType != "structure" && attachType != "attendance" && attachType != "sgs" {
		return c.Status(400).JSON(fiber.Map{"error": "Type must be either 'description', 'structure', 'attendance', or 'sgs'"})
	}

	courseDir := getCourseUploadDir(courseID)
	indexParam := c.Query("index")
	roomParam := strings.TrimSpace(c.Query("roomId"))
	fileURLParam := strings.TrimSpace(c.Query("fileUrl"))

	var course models.Course
	var currentList []CourseAttachmentItem
	var filesToRemove []string

	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&course, courseID).Error; err != nil {
			return fiber.NewError(404, "Course not found")
		}
		if IsRoundLockedTx(tx, courseID, 3, user) {
			return fiber.NewError(403, "ไม่สามารถแก้ไขไฟล์แนบ ปพ.5 ได้ เนื่องจากระยะที่ 3 ส่งตรวจ อนุมัติ หรือโอนคะแนนเข้า SGS แล้ว")
		}

		var rawJSON string
		switch attachType {
		case "description":
			rawJSON = course.DescriptionFiles
		case "structure":
			rawJSON = course.StructureFiles
		case "attendance":
			rawJSON = course.AttendanceFiles
		case "sgs":
			rawJSON = course.SGSFiles
		}
		if rawJSON != "" && rawJSON != "[]" {
			_ = json.Unmarshal([]byte(rawJSON), &currentList)
		} else {
			legacyPath := course.DescriptionFilePath
			legacyType := course.DescriptionFileType
			if attachType == "structure" {
				legacyPath = course.StructureFilePath
				legacyType = course.StructureFileType
			}
			if legacyPath != "" {
				currentList = append(currentList, CourseAttachmentItem{
					URL:    legacyPath,
					Type:   legacyType,
					Name:   filepath.Base(legacyPath),
					RoomID: "ALL",
				})
			}
		}

		canDeleteItem := func(item CourseAttachmentItem) error {
			if (attachType == "attendance" || attachType == "sgs") && !middleware.IsAcademicOrAbove(user) {
				if item.RoomID == "" || item.RoomID == "ALL" {
					var teacherCount int64
					tx.Model(&models.CourseTeacher{}).Where("course_id = ?", courseID).Count(&teacherCount)
					if teacherCount > 1 {
						var ct models.CourseTeacher
						if err := tx.Where("course_id = ? AND user_id = ? AND is_primary = true", courseID, user.ID).First(&ct).Error; err != nil {
							return fiber.NewError(403, "ครูร่วมสอนไม่สามารถลบไฟล์แนบส่วนกลาง (ALL) ได้")
						}
					}
				} else if allowed, errMsg := CheckTeacherRoomPermission(courseID, user, item.RoomID); !allowed {
					return fiber.NewError(403, errMsg)
				}
			}
			return nil
		}

		if fileURLParam != "" {
			filtered := make([]CourseAttachmentItem, 0, len(currentList))
			for _, item := range currentList {
				if item.URL == fileURLParam {
					if err := canDeleteItem(item); err != nil {
						return err
					}
					if localPath, ok := resolveSafeCourseFile(courseDir, item.URL); ok {
						filesToRemove = append(filesToRemove, localPath)
					}
				} else {
					filtered = append(filtered, item)
				}
			}
			currentList = filtered
		} else if indexParam != "" {
			idx, convErr := strconv.Atoi(indexParam)
			if convErr == nil && idx >= 0 && idx < len(currentList) {
				itemToRemove := currentList[idx]
				if err := canDeleteItem(itemToRemove); err != nil {
					return err
				}
				if localPath, ok := resolveSafeCourseFile(courseDir, itemToRemove.URL); ok {
					filesToRemove = append(filesToRemove, localPath)
				}
				currentList = append(currentList[:idx], currentList[idx+1:]...)
			}
		} else if roomParam != "" {
			filtered := make([]CourseAttachmentItem, 0, len(currentList))
			for _, item := range currentList {
				if item.RoomID == roomParam {
					if err := canDeleteItem(item); err != nil {
						return err
					}
					if localPath, ok := resolveSafeCourseFile(courseDir, item.URL); ok {
						filesToRemove = append(filesToRemove, localPath)
					}
				} else {
					filtered = append(filtered, item)
				}
			}
			currentList = filtered
		} else {
			for _, item := range currentList {
				if err := canDeleteItem(item); err != nil {
					return err
				}
			}
			for _, item := range currentList {
				if localPath, ok := resolveSafeCourseFile(courseDir, item.URL); ok {
					filesToRemove = append(filesToRemove, localPath)
				}
			}
			currentList = []CourseAttachmentItem{}
		}

		updatedJSONBytes, _ := json.Marshal(currentList)
		updatedJSON := string(updatedJSONBytes)
		updates := map[string]interface{}{}
		switch attachType {
		case "description":
			updates["description_files"] = updatedJSON
			course.DescriptionFiles = updatedJSON
			if len(currentList) > 0 {
				updates["description_file_path"] = currentList[0].URL
				updates["description_file_type"] = currentList[0].Type
				course.DescriptionFilePath = currentList[0].URL
				course.DescriptionFileType = currentList[0].Type
			} else {
				updates["description_file_path"] = ""
				updates["description_file_type"] = ""
				course.DescriptionFilePath = ""
				course.DescriptionFileType = ""
			}
		case "structure":
			updates["structure_files"] = updatedJSON
			course.StructureFiles = updatedJSON
			if len(currentList) > 0 {
				updates["structure_file_path"] = currentList[0].URL
				updates["structure_file_type"] = currentList[0].Type
				course.StructureFilePath = currentList[0].URL
				course.StructureFileType = currentList[0].Type
			} else {
				updates["structure_file_path"] = ""
				updates["structure_file_type"] = ""
				course.StructureFilePath = ""
				course.StructureFileType = ""
			}
		case "attendance":
			updates["attendance_files"] = updatedJSON
			course.AttendanceFiles = updatedJSON
		case "sgs":
			updates["sgs_files"] = updatedJSON
			course.SGSFiles = updatedJSON
		}

		return tx.Model(&models.Course{}).Where("id = ?", courseID).Updates(updates).Error
	})

	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถบันทึกข้อมูลไฟล์แนบได้", txErr)
	}

	for _, p := range filesToRemove {
		_ = os.Remove(p)
	}

	return c.JSON(fiber.Map{
		"message": "ลบไฟล์แนบเรียบร้อยแล้ว",
		"files":   currentList,
		"course":  course,
	})
}

// ServeCourseAttachmentFile serves private course attachment files after course-level authorization
func ServeCourseAttachmentFile(c *fiber.Ctx) error {
	courseID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course ID"})
	}

	fileName := strings.TrimSpace(c.Query("name"))
	if fileName == "" {
		return c.Status(400).JSON(fiber.Map{"error": "Missing file name"})
	}

	courseDir := getCourseUploadDir(courseID)
	safePath, ok := resolveSafeCourseFile(courseDir, fileName)
	if !ok {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid file path"})
	}

	// Verify requested file is actually registered on this course
	var course models.Course
	if err := database.DB.Select("description_files", "structure_files", "attendance_files", "sgs_files", "description_file_path", "structure_file_path").
		Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}
	baseName := filepath.Base(safePath)
	registered := false
	for _, raw := range []string{course.DescriptionFiles, course.StructureFiles, course.AttendanceFiles, course.SGSFiles} {
		if raw == "" || raw == "[]" {
			continue
		}
		var items []CourseAttachmentItem
		if err := json.Unmarshal([]byte(raw), &items); err == nil {
			for _, item := range items {
				if p, ok := resolveSafeCourseFile(courseDir, item.URL); ok && filepath.Base(p) == baseName {
					registered = true
					break
				}
			}
		}
		if registered {
			break
		}
	}
	if !registered {
		for _, leg := range []string{course.DescriptionFilePath, course.StructureFilePath} {
			if p, ok := resolveSafeCourseFile(courseDir, leg); ok && filepath.Base(p) == baseName {
				registered = true
				break
			}
		}
	}
	if !registered {
		return c.Status(404).JSON(fiber.Map{"error": "Attachment not found on course"})
	}

	if _, err := os.Stat(safePath); err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "File not found"})
	}

	switch strings.ToLower(filepath.Ext(safePath)) {
	case ".pdf":
		c.Set("Content-Type", "application/pdf")
	case ".png":
		c.Set("Content-Type", "image/png")
	case ".jpg", ".jpeg":
		c.Set("Content-Type", "image/jpeg")
	case ".webp":
		c.Set("Content-Type", "image/webp")
	}
	c.Set("X-Content-Type-Options", "nosniff")
	c.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	c.Set("Content-Disposition", "inline")
	return c.SendFile(safePath)
}

// SyncCourseStudents synchronizes newly added/moved students and SGS seat numbers into an existing course
func SyncCourseStudents(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var result *services.SyncResult
	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		var syncErr error
		result, syncErr = services.SyncCourseEnrollments(tx, courseID)
		return syncErr
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถซิงค์รายชื่อนักเรียนเข้าสู่รายวิชาได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "ซิงค์รายชื่อนักเรียนเข้าสู่รายวิชาสำเร็จ",
		"result":  result,
	})
}

