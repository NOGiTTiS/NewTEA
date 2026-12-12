package handlers

import (
	"fmt"
	"log"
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

// EnsureVerificationsExist makes sure 3 verification rounds exist for a course
func EnsureVerificationsExist(tx *gorm.DB, courseID uuid.UUID) ([]models.CourseVerification, error) {
	var verifications []models.CourseVerification
	if err := tx.Where("course_id = ?", courseID).Order("round asc").Find(&verifications).Error; err != nil {
		return nil, err
	}

	existingRounds := make(map[int]bool)
	for _, v := range verifications {
		existingRounds[v.Round] = true
	}

	var missing []models.CourseVerification
	for r := 1; r <= 3; r++ {
		if !existingRounds[r] {
			missing = append(missing, models.CourseVerification{
				ID:               uuid.New(),
				CourseID:         courseID,
				Round:            r,
				TeacherSubmitted: false,
				SGSTransferred:   false,
				DeptHeadStatus:   "PENDING",
				AcademicStatus:   "PENDING",
			})
		}
	}

	if len(missing) > 0 {
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&missing).Error; err != nil {
			return nil, err
		}
		verifications = nil
		if err := tx.Where("course_id = ?", courseID).Order("round asc").Find(&verifications).Error; err != nil {
			return nil, err
		}
	}

	return verifications, nil
}

// batchEnsureVerificationsExist batch-seeds missing 3 verification rounds for a slice of courses in 1 query
func batchEnsureVerificationsExist(courses []models.Course) {
	var missing []models.CourseVerification
	for _, crs := range courses {
		if len(crs.Verifications) >= 3 {
			continue
		}
		existing := make(map[int]bool, len(crs.Verifications))
		for _, v := range crs.Verifications {
			existing[v.Round] = true
		}
		for r := 1; r <= 3; r++ {
			if !existing[r] {
				missing = append(missing, models.CourseVerification{
					ID:               uuid.New(),
					CourseID:         crs.ID,
					Round:            r,
					TeacherSubmitted: false,
					SGSTransferred:   false,
					DeptHeadStatus:   "PENDING",
					AcademicStatus:   "PENDING",
				})
			}
		}
	}
	if len(missing) > 0 {
		_ = database.DB.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&missing, 200).Error
	}
}

// GetCourseVerifications returns the 3 verification rounds and associated term milestones
func GetCourseVerifications(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	verifications, err := EnsureVerificationsExist(database.DB, courseID)
	if err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดสถานะการตรวจรับรองได้", err)
	}

	var milestones []models.VerificationMilestone
	if course.TermID != uuid.Nil {
		database.DB.Where("term_id = ?", course.TermID).Order("round asc").Find(&milestones)
	}

	return c.JSON(fiber.Map{
		"verifications": verifications,
		"milestones":    milestones,
	})
}

type SubmitVerificationInput struct {
	Round int `json:"round"`
}

// SubmitCourseVerification handles teacher submission of a verification round
func SubmitCourseVerification(c *fiber.Ctx) error {
	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var input SubmitVerificationInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if input.Round < 1 || input.Round > 3 {
		return c.Status(400).JSON(fiber.Map{"error": "Round must be 1, 2, or 3"})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	var ver models.CourseVerification
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if _, err := EnsureVerificationsExist(tx, courseID); err != nil {
			return err
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND round = ?", courseID, input.Round).First(&ver).Error; err != nil {
			return fiber.NewError(404, "Verification round not found")
		}
		if ver.SGSTransferred || strings.EqualFold(ver.AcademicStatus, "APPROVED") {
			return fiber.NewError(403, "ระยะนี้ได้รับการอนุมัติหรือส่งคะแนนเข้า SGS แล้ว กรุณายื่นคำขอปลดล็อกแทน")
		}
		if ver.TeacherSubmitted && ver.DeptHeadStatus != "REVISE" && ver.AcademicStatus != "REVISE" {
			return fiber.NewError(400, "ระยะนี้ถูกส่งตรวจแล้วและกำลังรอการตรวจสอบ")
		}
		now := time.Now()
		ver.TeacherSubmitted = true
		ver.TeacherSubmittedAt = &now
		ver.DeptHeadStatus = "PENDING"
		ver.AcademicStatus = "PENDING"
		return tx.Save(&ver).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถบันทึกการส่งตรวจได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("ส่งตรวจคะแนนระยะที่ %d เรียบร้อยแล้ว", input.Round),
		"verification": ver,
	})
}

type ReviewVerificationInput struct {
	Round   int    `json:"round"`
	Status  string `json:"status"` // APPROVED, REVISE
	Comment string `json:"comment"`
}

// ReviewDeptHeadVerification handles approval or return by Department Head
func ReviewDeptHeadVerification(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	// Permission check: SUPER_ADMIN, ADMIN, or DEPT_HEAD of course's department (non-empty)
	isAdmin := middleware.IsAdminOrAbove(user)
	isDeptHead := strings.EqualFold(user.Role, "DEPT_HEAD") && strings.TrimSpace(user.Department) != "" && strings.EqualFold(user.Department, course.Department)
	if !isAdmin && !isDeptHead {
		return c.Status(403).JSON(fiber.Map{"error": "Forbidden: ท่านไม่มีสิทธิ์ตรวจรับรองวิชาของกลุ่มสาระฯ นี้"})
	}

	var input ReviewVerificationInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if input.Round < 1 || input.Round > 3 {
		return c.Status(400).JSON(fiber.Map{"error": "Round must be 1, 2, or 3"})
	}

	input.Status = strings.ToUpper(strings.TrimSpace(input.Status))
	if input.Status != "APPROVED" && input.Status != "REVISE" {
		return c.Status(400).JSON(fiber.Map{"error": "Status must be APPROVED or REVISE"})
	}

	var ver models.CourseVerification
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND round = ?", courseID, input.Round).First(&ver).Error; err != nil {
			return fiber.NewError(404, "Verification round not found")
		}
		if !ver.TeacherSubmitted {
			return fiber.NewError(400, "ครูผู้สอนยังไม่ได้ส่งตรวจคะแนนในระยะนี้")
		}
		if input.Status == "REVISE" && (strings.EqualFold(ver.AcademicStatus, "APPROVED") || ver.SGSTransferred) {
			return fiber.NewError(403, "ฝ่ายวิชาการอนุมัติหรือโอนคะแนนเข้า SGS แล้ว กรุณาใช้ระบบคำขอปลดล็อกแทน")
		}
		now := time.Now()
		ver.DeptHeadStatus = input.Status
		ver.DeptHeadComment = input.Comment
		ver.DeptHeadReviewedAt = &now
		if input.Status == "REVISE" {
			ver.TeacherSubmitted = false
		}
		return tx.Save(&ver).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถบันทึกผลการตรวจรับรองได้", txErr)
	}

	statusLabel := "รับรองเรียบร้อยแล้ว"
	if input.Status == "REVISE" {
		statusLabel = "ส่งกลับให้แก้ไข"
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("หัวหน้ากลุ่มสาระฯ %s ระยะที่ %d", statusLabel, input.Round),
		"verification": ver,
	})
}

// ReviewAcademicVerification handles approval or return by Academic Affairs
func ReviewAcademicVerification(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	// Permission check: ADMIN or ACADEMIC
	isAdmin := middleware.IsAdminOrAbove(user)
	isAcademic := strings.EqualFold(user.Role, "ACADEMIC")
	if !isAdmin && !isAcademic {
		return c.Status(403).JSON(fiber.Map{"error": "Forbidden: เฉพาะฝ่ายวิชาการหรือผู้ดูแลระบบเท่านั้น"})
	}

	var input ReviewVerificationInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}
	if input.Round < 1 || input.Round > 3 {
		return c.Status(400).JSON(fiber.Map{"error": "Round must be 1, 2, or 3"})
	}

	input.Status = strings.ToUpper(strings.TrimSpace(input.Status))
	if input.Status != "APPROVED" && input.Status != "REVISE" {
		return c.Status(400).JSON(fiber.Map{"error": "Status must be APPROVED or REVISE"})
	}

	var ver models.CourseVerification
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND round = ?", courseID, input.Round).First(&ver).Error; err != nil {
			return fiber.NewError(404, "Verification round not found")
		}
		if !ver.TeacherSubmitted && !isAdmin {
			return fiber.NewError(400, "ครูผู้สอนยังไม่ได้ส่งตรวจคะแนนในระยะนี้")
		}
		if input.Status == "APPROVED" && !strings.EqualFold(ver.DeptHeadStatus, "APPROVED") && !isAdmin {
			return fiber.NewError(400, "หัวหน้ากลุ่มสาระฯ ยังไม่ได้ตรวจรับรองระยะนี้")
		}
		if input.Status == "REVISE" && ver.SGSTransferred {
			return fiber.NewError(403, "วิชานี้โอนคะแนนเข้า SGS แล้ว กรุณาใช้ระบบอนุมัติปลดล็อกแทน")
		}
		now := time.Now()
		ver.AcademicStatus = input.Status
		ver.AcademicComment = input.Comment
		ver.AcademicReviewedAt = &now
		if input.Status == "REVISE" {
			ver.TeacherSubmitted = false
		}
		return tx.Save(&ver).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถบันทึกผลการอนุมัติได้", txErr)
	}

	statusLabel := "อนุมัติเรียบร้อยแล้ว"
	if input.Status == "REVISE" {
		statusLabel = "ส่งกลับให้แก้ไข"
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("ฝ่ายวิชาการ %s ระยะที่ %d", statusLabel, input.Round),
		"verification": ver,
	})
}

type ToggleSGSInput struct {
	SGSTransferred bool `json:"sgsTransferred"`
}

// ToggleSGSTransferred marks whether grades have been transferred to SGS
func ToggleSGSTransferred(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	isAdmin := middleware.IsAdminOrAbove(user)
	isAcademic := strings.EqualFold(user.Role, "ACADEMIC")
	if !isAdmin && !isAcademic {
		return c.Status(403).JSON(fiber.Map{"error": "Forbidden: เฉพาะฝ่ายวิชาการหรือผู้ดูแลระบบเท่านั้น"})
	}

	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var input ToggleSGSInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	// Update round 3 SGS status inside transaction with existence & approval guards
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if _, err := EnsureVerificationsExist(tx, courseID); err != nil {
			return err
		}
		var ver models.CourseVerification
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND round = 3", courseID).First(&ver).Error; err != nil {
			return fiber.NewError(404, "ไม่พบข้อมูลการตรวจระยะที่ 3")
		}
		if input.SGSTransferred && !strings.EqualFold(ver.AcademicStatus, "APPROVED") && !isAdmin {
			return fiber.NewError(400, "ไม่สามารถทำเครื่องหมายส่งเข้า SGS ได้ เนื่องจากระยะที่ 3 ยังไม่ได้รับการอนุมัติจากฝ่ายวิชาการ")
		}
		ver.SGSTransferred = input.SGSTransferred
		return tx.Save(&ver).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถอัปเดตสถานะการโอนคะแนนเข้า SGS ได้", txErr)
	}

	msg := "บันทึกว่าส่งคะแนนเข้า SGS เรียบร้อยแล้ว"
	if !input.SGSTransferred {
		msg = "ยกเลิกสถานะส่งคะแนนเข้า SGS"
	}

	return c.JSON(fiber.Map{
		"message":        msg,
		"sgsTransferred": input.SGSTransferred,
	})
}

type RequestUnlockInput struct {
	Round  int    `json:"round"`
	Reason string `json:"reason"`
}

// RequestCourseUnlock allows a course teacher to request gradebook unlock
func RequestCourseUnlock(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var input RequestUnlockInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if input.Round < 1 || input.Round > 3 {
		return c.Status(400).JSON(fiber.Map{"error": "Round must be 1, 2, or 3"})
	}

	reason := strings.TrimSpace(input.Reason)
	if reason == "" {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุเหตุผลในการขอปลดล็อกแก้ไขคะแนน"})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	// Verify teacher permission (creator, co-teacher, or admin)
	isAdmin := middleware.IsAdminOrAbove(user)
	if !isAdmin && course.CreatedByID != user.ID {
		var ct models.CourseTeacher
		if err := database.DB.Where("course_id = ? AND user_id = ?", courseID, user.ID).First(&ct).Error; err != nil {
			return c.Status(403).JSON(fiber.Map{"error": "ท่านไม่มีสิทธิ์ขอปลดล็อกคะแนนรายวิชานี้"})
		}
	}

	// Ensure verification exists
	var ver models.CourseVerification
	if err := database.DB.Where("course_id = ? AND round = ?", courseID, input.Round).First(&ver).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Verification round not found"})
	}

	// Check if already unlocked
	if !ver.TeacherSubmitted || ver.DeptHeadStatus == "REVISE" || ver.AcademicStatus == "REVISE" {
		return c.Status(400).JSON(fiber.Map{"error": "ตารางคะแนนในระยะนี้ไม่ได้ถูกล็อกอยู่ ท่านสามารถแก้ไขคะแนนได้ทันที"})
	}

	now := time.Now()
	ver.UnlockRequested = true
	ver.UnlockReason = reason
	ver.UnlockRequestedAt = &now

	if err := database.DB.Save(&ver).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถส่งคำขอปลดล็อกได้", err)
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("ยื่นคำขอปลดล็อกแก้ไขคะแนนระยะที่ %d เรียบร้อยแล้ว กำลังรอการอนุมัติ", input.Round),
		"verification": ver,
	})
}

type ApproveUnlockInput struct {
	Round int `json:"round"`
}

// ApproveCourseUnlock approves unlock request and unblocks teacher editing
func ApproveCourseUnlock(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var input ApproveUnlockInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	if input.Round < 1 || input.Round > 3 {
		return c.Status(400).JSON(fiber.Map{"error": "Round must be 1, 2, or 3"})
	}

	isAdmin := middleware.IsAdminOrAbove(user)
	isAcademic := strings.EqualFold(user.Role, "ACADEMIC")
	isDeptHead := strings.EqualFold(user.Role, "DEPT_HEAD") && strings.TrimSpace(user.Department) != "" && strings.EqualFold(user.Department, course.Department)

	var ver models.CourseVerification
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND round = ?", courseID, input.Round).First(&ver).Error; err != nil {
			return fiber.NewError(404, "Verification round not found")
		}
		if !ver.UnlockRequested {
			return fiber.NewError(400, "ไม่พบคำขอปลดล็อกที่รออนุมัติในระยะนี้")
		}

		// If Academic already approved or Round 3 transferred to SGS, only Academic or Admin/SuperAdmin can unlock
		if (input.Round == 3 && ver.SGSTransferred) || strings.EqualFold(ver.AcademicStatus, "APPROVED") {
			if !isAdmin && !isAcademic {
				return fiber.NewError(403, "วิชานี้ได้รับการอนุมัติจากฝ่ายวิชาการหรือส่งคะแนนเข้า SGS แล้ว การปลดล็อกต้องได้รับความเห็นชอบจากฝ่ายวิชาการเท่านั้น")
			}
		} else if !isAdmin && !isAcademic && !isDeptHead {
			return fiber.NewError(403, "ท่านไม่มีสิทธิ์อนุมัติการปลดล็อกรายวิชานี้")
		}

		now := time.Now()
		ver.TeacherSubmitted = false // Unlocks the gradebook!
		ver.UnlockRequested = false
		if input.Round == 3 && ver.SGSTransferred {
			ver.SGSTransferred = false // Prevent unlock deadlock so teacher can re-submit and re-attach PP5
		}
		ver.DeptHeadStatus = "REVISE"
		ver.AcademicStatus = "PENDING"
		ver.UnlockApprovedBy = user.Name
		ver.UnlockApprovedAt = &now
		return tx.Save(&ver).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถอนุมัติคำขอปลดล็อกได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("อนุมัติปลดล็อกระยะที่ %d เรียบร้อยแล้ว ตารางคะแนนเปิดให้ครูแก้ไขได้ทันที", input.Round),
		"verification": ver,
	})
}

type RejectUnlockInput struct {
	Round  int    `json:"round"`
	Reason string `json:"reason"`
}

// RejectCourseUnlock rejects unlock request with reason
func RejectCourseUnlock(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	id := c.Params("id")
	courseID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid course id"})
	}

	var input RejectUnlockInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Course not found"})
	}

	if input.Round < 1 || input.Round > 3 {
		return c.Status(400).JSON(fiber.Map{"error": "Round must be 1, 2, or 3"})
	}

	isAdmin := middleware.IsAdminOrAbove(user)
	isAcademic := strings.EqualFold(user.Role, "ACADEMIC")
	isDeptHead := strings.EqualFold(user.Role, "DEPT_HEAD") && strings.TrimSpace(user.Department) != "" && strings.EqualFold(user.Department, course.Department)

	var ver models.CourseVerification
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ? AND round = ?", courseID, input.Round).First(&ver).Error; err != nil {
			return fiber.NewError(404, "Verification round not found")
		}
		if !ver.UnlockRequested {
			return fiber.NewError(400, "ไม่พบคำขอปลดล็อกที่รออนุมัติในระยะนี้")
		}
		if (input.Round == 3 && ver.SGSTransferred) || strings.EqualFold(ver.AcademicStatus, "APPROVED") {
			if !isAdmin && !isAcademic {
				return fiber.NewError(403, "คำขอปลดล็อกนี้ต้องได้รับการพิจารณาจากฝ่ายวิชาการเท่านั้น")
			}
		} else if !isAdmin && !isAcademic && !isDeptHead {
			return fiber.NewError(403, "ท่านไม่มีสิทธิ์ปฏิเสธคำขอปลดล็อกนี้")
		}
		ver.UnlockRequested = false
		if input.Reason != "" {
			ver.DeptHeadComment = "คำขอปลดล็อกถูกปฏิเสธ: " + input.Reason
		}
		return tx.Save(&ver).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถปฏิเสธคำขอปลดล็อกได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message":      fmt.Sprintf("ปฏิเสธคำขอปลดล็อกระยะที่ %d เรียบร้อยแล้ว", input.Round),
		"verification": ver,
	})
}

// DeptHeadCourseSummaryDTO holds course verification overview for Dept Head
type DeptHeadCourseSummaryDTO struct {
	Course        models.Course              `json:"course"`
	PrimaryTeacher string                     `json:"primaryTeacher"`
	Rooms         []string                   `json:"rooms"`
	EnrolledCount int                        `json:"enrolledCount"`
	Verifications []models.CourseVerification `json:"verifications"`
}

// GetDeptHeadCourses lists courses in the department of the logged-in Dept Head
func GetDeptHeadCourses(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	isAdmin := middleware.IsAdminOrAbove(user)
	isDeptHead := strings.EqualFold(user.Role, "DEPT_HEAD")
	if !isAdmin && !isDeptHead {
		return c.Status(403).JSON(fiber.Map{"error": "Forbidden: เฉพาะหัวหน้ากลุ่มสาระฯ หรือผู้ดูแลระบบเท่านั้น"})
	}

	termIDQuery := c.Query("termId")
	deptQuery := c.Query("department")

	// If dept head (not admin), force their department and block unassigned dept heads
	targetDept := strings.TrimSpace(user.Department)
	if !isAdmin && targetDept == "" {
		return c.Status(403).JSON(fiber.Map{"error": "บัญชีหัวหน้ากลุ่มสาระฯ ยังไม่ได้กำหนดกลุ่มสาระการเรียนรู้"})
	}
	if isAdmin && deptQuery != "" {
		targetDept = deptQuery
	}

	query := database.DB.Model(&models.Course{}).
		Preload("Term").
		Preload("Teachers.User").
		Preload("Verifications", func(db *gorm.DB) *gorm.DB {
			return db.Order("round asc")
		})

	if targetDept != "" {
		query = query.Where("department = ?", targetDept)
	}

	if termIDQuery != "" {
		if termUUID, err := uuid.Parse(termIDQuery); err == nil {
			query = query.Where("term_id = ?", termUUID)
		}
	} else {
		// Default to active term
		var activeTerm models.AcademicTerm
		if err := database.DB.Where("is_active = ?", true).First(&activeTerm).Error; err == nil {
			query = query.Where("term_id = ?", activeTerm.ID)
		}
	}

	var courses []models.Course
	if err := query.Order("course_code asc").Find(&courses).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายการวิชาได้", err)
	}

	countMap, roomsMap := batchLoadCourseEnrollmentStats(courses)
	batchEnsureVerificationsExist(courses)

	result := make([]DeptHeadCourseSummaryDTO, len(courses))
	for i, course := range courses {
		if len(course.Verifications) < 3 {
			database.DB.Where("course_id = ?", course.ID).Order("round asc").Find(&course.Verifications)
		}

		enrolledCount := countMap[course.ID]
		rooms := resolveCourseRooms(roomsMap[course.ID], course.TargetRooms)
		if course.Verifications == nil {
			course.Verifications = []models.CourseVerification{}
		}

		primaryTeacherName := ""
		for _, t := range course.Teachers {
			if t.IsPrimary && t.User.Name != "" {
				primaryTeacherName = t.User.Name
				break
			}
		}
		if primaryTeacherName == "" && len(course.Teachers) > 0 && course.Teachers[0].User.Name != "" {
			primaryTeacherName = course.Teachers[0].User.Name
		}

		result[i] = DeptHeadCourseSummaryDTO{
			Course:         course,
			PrimaryTeacher: primaryTeacherName,
			Rooms:          rooms,
			EnrolledCount:  enrolledCount,
			Verifications:  course.Verifications,
		}
	}

	return c.JSON(fiber.Map{
		"department": targetDept,
		"total":      len(result),
		"courses":    result,
	})
}

// AcademicOverviewStats holds school-wide counts of verification statuses
type AcademicOverviewStats struct {
	TotalCourses       int `json:"totalCourses"`
	Round1Submitted    int `json:"round1Submitted"`
	Round1Approved     int `json:"round1Approved"`
	Round1Revise       int `json:"round1Revise"`
	Round2Submitted    int `json:"round2Submitted"`
	Round2Approved     int `json:"round2Approved"`
	Round2Revise       int `json:"round2Revise"`
	Round3Submitted    int `json:"round3Submitted"`
	Round3Approved     int `json:"round3Approved"`
	Round3Revise       int `json:"round3Revise"`
	SGSTransferredCount int `json:"sgsTransferredCount"`
	UnlockRequestedCount int `json:"unlockRequestedCount"`
}

// AcademicOverviewCourseDTO represents a row in the TEA68-like Academic Affairs tracking grid
type AcademicOverviewCourseDTO struct {
	ID             uuid.UUID                  `json:"id"`
	CourseCode     string                     `json:"courseCode"`
	CourseName     string                     `json:"courseName"`
	Department     string                     `json:"department"`
	Credits        float64                    `json:"credits"`
	TotalHours     int                        `json:"totalHours"`
	CourseType     string                     `json:"courseType"`
	PrimaryTeacher string                     `json:"primaryTeacher"`
	Teachers       []string                   `json:"teachers"`
	Rooms          []string                   `json:"rooms"`
	EnrolledCount  int                        `json:"enrolledCount"`
	Verifications  []models.CourseVerification `json:"verifications"`
}

// GetAcademicOverview returns complete verification tracking grid for Academic Affairs
func GetAcademicOverview(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(401).JSON(fiber.Map{"error": "Unauthorized"})
	}

	isAdmin := middleware.IsAdminOrAbove(user)
	isAcademic := strings.EqualFold(user.Role, "ACADEMIC")
	if !isAdmin && !isAcademic {
		return c.Status(403).JSON(fiber.Map{"error": "Forbidden: เฉพาะฝ่ายวิชาการหรือผู้ดูแลระบบเท่านั้น"})
	}

	termIDQuery := c.Query("termId")
	deptQuery := c.Query("department")
	gradeQuery := c.Query("gradeLevel") // 4, 5, 6
	statusQuery := c.Query("status")     // PENDING, APPROVED, REVISE, SUBMITTED

	// Determine term
	var targetTerm models.AcademicTerm
	if termIDQuery != "" {
		if termUUID, err := uuid.Parse(termIDQuery); err == nil {
			database.DB.Where("id = ?", termUUID).First(&targetTerm)
		}
	}
	if targetTerm.ID == uuid.Nil {
		database.DB.Where("is_active = ?", true).First(&targetTerm)
	}

	query := database.DB.Model(&models.Course{}).
		Preload("Term").
		Preload("Teachers.User").
		Preload("Verifications", func(db *gorm.DB) *gorm.DB {
			return db.Order("round asc")
		})

	if targetTerm.ID != uuid.Nil {
		query = query.Where("term_id = ?", targetTerm.ID)
	}

	if deptQuery != "" && deptQuery != "ALL" {
		query = query.Where("department = ?", deptQuery)
	}

	var courses []models.Course
	if err := query.Order("course_code asc").Find(&courses).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดข้อมูลรายวิชาได้", err)
	}

	countMap, roomsMap := batchLoadCourseEnrollmentStats(courses)
	batchEnsureVerificationsExist(courses)

	rows := make([]AcademicOverviewCourseDTO, 0, len(courses))
	stats := AcademicOverviewStats{}

	for _, course := range courses {
		if len(course.Verifications) < 3 {
			database.DB.Where("course_id = ?", course.ID).Order("round asc").Find(&course.Verifications)
		}
		if course.Verifications == nil {
			course.Verifications = []models.CourseVerification{}
		}

		enrolledCount := countMap[course.ID]
		rooms := resolveCourseRooms(roomsMap[course.ID], course.TargetRooms)

		// Filter by grade level if specified
		if gradeQuery != "" && gradeQuery != "ALL" {
			matchedGrade := false
			for _, r := range rooms {
				if strings.HasPrefix(r, gradeQuery+".") {
					matchedGrade = true
					break
				}
			}
			if !matchedGrade {
				continue
			}
		}

		primaryTeacherName := ""
		teacherNames := []string{}
		for _, t := range course.Teachers {
			if t.User.Name != "" {
				teacherNames = append(teacherNames, t.User.Name)
				if t.IsPrimary && primaryTeacherName == "" {
					primaryTeacherName = t.User.Name
				}
			}
		}
		if primaryTeacherName == "" && len(teacherNames) > 0 {
			primaryTeacherName = teacherNames[0]
		}

		// Calculate stats for this course
		for _, v := range course.Verifications {
			if v.UnlockRequested {
				stats.UnlockRequestedCount++
			}
			switch v.Round {
			case 1:
				if v.TeacherSubmitted {
					stats.Round1Submitted++
				}
				if v.AcademicStatus == "APPROVED" {
					stats.Round1Approved++
				}
				if v.AcademicStatus == "REVISE" || v.DeptHeadStatus == "REVISE" {
					stats.Round1Revise++
				}
			case 2:
				if v.TeacherSubmitted {
					stats.Round2Submitted++
				}
				if v.AcademicStatus == "APPROVED" {
					stats.Round2Approved++
				}
				if v.AcademicStatus == "REVISE" || v.DeptHeadStatus == "REVISE" {
					stats.Round2Revise++
				}
			case 3:
				if v.TeacherSubmitted {
					stats.Round3Submitted++
				}
				if v.AcademicStatus == "APPROVED" {
					stats.Round3Approved++
				}
				if v.AcademicStatus == "REVISE" || v.DeptHeadStatus == "REVISE" {
					stats.Round3Revise++
				}
				if v.SGSTransferred {
					stats.SGSTransferredCount++
				}
			}
		}

		// Filter by status if specified
		if statusQuery != "" && statusQuery != "ALL" {
			hasMatchingStatus := false
			for _, v := range course.Verifications {
				if statusQuery == "UNLOCK_REQUEST" && v.UnlockRequested {
					hasMatchingStatus = true
					break
				}
				if statusQuery == "SUBMITTED" && v.TeacherSubmitted {
					hasMatchingStatus = true
					break
				}
				if statusQuery == "APPROVED" && (v.AcademicStatus == "APPROVED" || v.DeptHeadStatus == "APPROVED") {
					hasMatchingStatus = true
					break
				}
				if statusQuery == "REVISE" && (v.AcademicStatus == "REVISE" || v.DeptHeadStatus == "REVISE") {
					hasMatchingStatus = true
					break
				}
				if statusQuery == "PENDING" && !v.TeacherSubmitted {
					hasMatchingStatus = true
					break
				}
				if statusQuery == "SGS" && v.SGSTransferred {
					hasMatchingStatus = true
					break
				}
			}
			if !hasMatchingStatus {
				continue
			}
		}

		rows = append(rows, AcademicOverviewCourseDTO{
			ID:             course.ID,
			CourseCode:     course.CourseCode,
			CourseName:     course.CourseName,
			Department:     course.Department,
			Credits:        course.Credits,
			TotalHours:     course.TotalHours,
			CourseType:     course.CourseType,
			PrimaryTeacher: primaryTeacherName,
			Teachers:       teacherNames,
			Rooms:          rooms,
			EnrolledCount:  enrolledCount,
			Verifications:  course.Verifications,
		})
	}
	stats.TotalCourses = len(rows)

	return c.JSON(fiber.Map{
		"term":    targetTerm,
		"total":   len(rows),
		"courses": rows,
		"stats":   stats,
	})
}

func batchLoadCourseEnrollmentStats(courses []models.Course) (map[uuid.UUID]int, map[uuid.UUID][]string) {
	countMap := make(map[uuid.UUID]int, len(courses))
	roomsMap := make(map[uuid.UUID][]string, len(courses))
	if len(courses) == 0 {
		return countMap, roomsMap
	}

	courseIDs := make([]uuid.UUID, len(courses))
	for i, c := range courses {
		courseIDs[i] = c.ID
	}

	type countRow struct {
		CourseID uuid.UUID
		Cnt      int
	}
	var countRows []countRow
	if err := database.DB.Model(&models.CourseEnrollment{}).
		Select("course_id, COUNT(*) as cnt").
		Where("course_id IN ? AND status = ?", courseIDs, "ENROLLED").
		Group("course_id").
		Scan(&countRows).Error; err != nil {
		log.Printf("[WARN] batchLoadCourseEnrollmentStats count query failed: %v", err)
	}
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
		log.Printf("[WARN] batchLoadCourseEnrollmentStats room query failed: %v", err)
	}
	for _, r := range roomRows {
		roomsMap[r.CourseID] = append(roomsMap[r.CourseID], r.RoomID)
	}
	for courseID, rList := range roomsMap {
		sortRoomIDs(rList)
		roomsMap[courseID] = rList
	}

	return countMap, roomsMap
}
