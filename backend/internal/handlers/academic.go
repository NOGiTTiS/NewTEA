package handlers

import (
	"fmt"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/models"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

func parseBangkokDate(dateStr string) (time.Time, error) {
	loc, err := time.LoadLocation("Asia/Bangkok")
	if err != nil {
		loc = time.FixedZone("ICT", 7*60*60)
	}
	return time.ParseInLocation("2006-01-02", dateStr, loc)
}

// GetAcademicTerms returns all terms and the currently active one
func GetAcademicTerms(c *fiber.Ctx) error {
	terms := make([]models.AcademicTerm, 0)
	if err := database.DB.Order("year desc, semester desc").Find(&terms).Error; err != nil {
		return c.Status(500).JSON(fiber.Map{"error": "Failed to fetch terms"})
	}

	return c.JSON(fiber.Map{
		"terms": terms,
	})
}

type CreateTermInput struct {
	Year      int    `json:"year"`     // 2568, 2569
	Semester  int    `json:"semester"` // 1, 2
	IsActive  bool   `json:"isActive"`
	StartDate string `json:"startDate"` // YYYY-MM-DD
	EndDate   string `json:"endDate"`   // YYYY-MM-DD
}

// CreateAcademicTerm creates a new semester and automatically seeds the 3 standard verification milestones
func CreateAcademicTerm(c *fiber.Ctx) error {
	var input CreateTermInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	start, _ := parseBangkokDate(input.StartDate)
	end, _ := parseBangkokDate(input.EndDate)
	if start.IsZero() {
		start = time.Now()
	}
	if end.IsZero() {
		end = time.Now().AddDate(0, 5, 0)
	}

	term := models.AcademicTerm{
		ID:        uuid.New(),
		Year:      input.Year,
		Semester:  input.Semester,
		IsActive:  input.IsActive,
		StartDate: start,
		EndDate:   end,
	}

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if input.IsActive {
			if err := tx.Model(&models.AcademicTerm{}).Where("is_active = ?", true).Update("is_active", false).Error; err != nil {
				return err
			}
		}
		if err := tx.Create(&term).Error; err != nil {
			return err
		}
		milestones := []models.VerificationMilestone{
			{
				ID:               uuid.New(),
				TermID:           term.ID,
				Round:            1,
				Title:            "ตรวจครั้งที่ 1 (ก่อนกลางภาค)",
				TeacherDeadline:  start.AddDate(0, 1, 15),
				AcademicDeadline: start.AddDate(0, 1, 22),
			},
			{
				ID:               uuid.New(),
				TermID:           term.ID,
				Round:            2,
				Title:            "ตรวจครั้งที่ 2 (กลางภาค)",
				TeacherDeadline:  start.AddDate(0, 2, 20),
				AcademicDeadline: start.AddDate(0, 2, 27),
			},
			{
				ID:               uuid.New(),
				TermID:           term.ID,
				Round:            3,
				Title:            "ตรวจครั้งที่ 3 (หลังกลางภาค/ปลายภาค) + ส่ง SGS",
				TeacherDeadline:  end.AddDate(0, 0, -10),
				AcademicDeadline: end,
			},
		}
		return tx.Create(&milestones).Error
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถสร้างปีการศึกษาได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "Academic term created successfully",
		"term":    term,
	})
}

// ActivateAcademicTerm sets a term as active and others as inactive
func ActivateAcademicTerm(c *fiber.Ctx) error {
	id := c.Params("id")
	termID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var term models.AcademicTerm
		if err := tx.Where("id = ?", termID).First(&term).Error; err != nil {
			return fiber.NewError(404, "ไม่พบภาคเรียนที่ระบุ")
		}
		if err := tx.Model(&models.AcademicTerm{}).Where("is_active = ?", true).Update("is_active", false).Error; err != nil {
			return err
		}
		return tx.Model(&models.AcademicTerm{}).Where("id = ?", termID).Update("is_active", true).Error
	})
	if err != nil {
		if fe, ok := err.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถเปิดใช้งานภาคเรียนได้", err)
	}

	return c.JSON(fiber.Map{"message": "Academic term activated successfully"})
}

// UpdateAcademicTerm updates year, semester, dates, or active status
func UpdateAcademicTerm(c *fiber.Ctx) error {
	id := c.Params("id")
	termID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}

	var input CreateTermInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var term models.AcademicTerm
	if err := database.DB.Where("id = ?", termID).First(&term).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบข้อมูลปีการศึกษา"})
	}

	if input.Year > 0 {
		term.Year = input.Year
	}
	if input.Semester > 0 {
		term.Semester = input.Semester
	}

	if input.StartDate != "" {
		if start, err := parseBangkokDate(input.StartDate); err == nil {
			term.StartDate = start
		}
	}
	if input.EndDate != "" {
		if end, err := parseBangkokDate(input.EndDate); err == nil {
			term.EndDate = end
		}
	}

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if input.IsActive && !term.IsActive {
			if err := tx.Model(&models.AcademicTerm{}).Where("is_active = ?", true).Update("is_active", false).Error; err != nil {
				return err
			}
			term.IsActive = true
		} else if !input.IsActive && term.IsActive {
			term.IsActive = false
		}
		return tx.Save(&term).Error
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถอัปเดตปีการศึกษาได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "แก้ไขข้อมูลปีการศึกษาสำเร็จ",
		"term":    term,
	})
}

// DeleteAcademicTerm deletes an academic term and cascade deletes its milestones
func DeleteAcademicTerm(c *fiber.Ctx) error {
	id := c.Params("id")
	termID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}

	var term models.AcademicTerm
	if err := database.DB.Where("id = ?", termID).First(&term).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบข้อมูลปีการศึกษา"})
	}

	// Check if any courses are bound to this term
	var courseCount int64
	database.DB.Model(&models.Course{}).Where("term_id = ?", termID).Count(&courseCount)
	if courseCount > 0 {
		return c.Status(400).JSON(fiber.Map{
			"error": fmt.Sprintf("ไม่สามารถลบปีการศึกษานี้ได้ เนื่องจากมีรายวิชาเปิดสอนอยู่ %d วิชา", courseCount),
		})
	}

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("term_id = ?", termID).Delete(&models.VerificationMilestone{}).Error; err != nil {
			return err
		}
		return tx.Delete(&term).Error
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถลบปีการศึกษาได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "ลบปีการศึกษาสำเร็จ",
	})
}

// GetMilestones returns the verification milestones for a term
func GetMilestones(c *fiber.Ctx) error {
	id := c.Params("id")
	termID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}

	var milestones []models.VerificationMilestone
	database.DB.Where("term_id = ?", termID).Order("round asc").Find(&milestones)

	return c.JSON(fiber.Map{
		"milestones": milestones,
	})
}

type UpdateMilestonesInput struct {
	Milestones []struct {
		ID               string `json:"id"`
		Round            int    `json:"round"`
		Title            string `json:"title"`
		TeacherDeadline  string `json:"teacherDeadline"`
		AcademicDeadline string `json:"academicDeadline"`
	} `json:"milestones"`
}

// UpdateMilestones saves updated dates for verification rounds
func UpdateMilestones(c *fiber.Ctx) error {
	id := c.Params("id")
	termID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}

	var input UpdateMilestonesInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		for _, item := range input.Milestones {
			tDeadline, _ := parseBangkokDate(item.TeacherDeadline)
			aDeadline, _ := parseBangkokDate(item.AcademicDeadline)

			var ms models.VerificationMilestone
			if item.ID != "" {
				mid, _ := uuid.Parse(item.ID)
				tx.Where("id = ? AND term_id = ?", mid, termID).First(&ms)
			} else {
				tx.Where("term_id = ? AND round = ?", termID, item.Round).First(&ms)
			}

			if ms.ID != uuid.Nil {
				ms.Title = item.Title
				if !tDeadline.IsZero() {
					ms.TeacherDeadline = tDeadline
				}
				if !aDeadline.IsZero() {
					ms.AcademicDeadline = aDeadline
				}
				if err := tx.Save(&ms).Error; err != nil {
					return err
				}
			}
		}
		return nil
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกกำหนดการตรวจได้", err)
	}

	var updated []models.VerificationMilestone
	database.DB.Where("term_id = ?", termID).Order("round asc").Find(&updated)

	return c.JSON(fiber.Map{
		"message":    "บันทึกกำหนดการตรวจสำเร็จ",
		"milestones": updated,
	})
}

type CreateMilestoneInput struct {
	Round            int    `json:"round"`
	Title            string `json:"title"`
	TeacherDeadline  string `json:"teacherDeadline"`
	AcademicDeadline string `json:"academicDeadline"`
}

// CreateMilestone adds a milestone to a term
func CreateMilestone(c *fiber.Ctx) error {
	id := c.Params("id")
	termID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}

	var input CreateMilestoneInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	tDeadline, _ := parseBangkokDate(input.TeacherDeadline)
	aDeadline, _ := parseBangkokDate(input.AcademicDeadline)
	if tDeadline.IsZero() {
		tDeadline = time.Now().AddDate(0, 1, 0)
	}
	if aDeadline.IsZero() {
		aDeadline = tDeadline.AddDate(0, 0, 7)
	}

	if input.Round <= 0 {
		var maxRound struct{ Max int }
		database.DB.Model(&models.VerificationMilestone{}).Where("term_id = ?", termID).Select("COALESCE(MAX(round), 0) as max").Scan(&maxRound)
		input.Round = maxRound.Max + 1
	}

	ms := models.VerificationMilestone{
		ID:               uuid.New(),
		TermID:           termID,
		Round:            input.Round,
		Title:            input.Title,
		TeacherDeadline:  tDeadline,
		AcademicDeadline: aDeadline,
	}

	if err := database.DB.Create(&ms).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถสร้างกำหนดการส่งตรวจได้", err)
	}

	return c.Status(201).JSON(fiber.Map{
		"message":   "เพิ่มกำหนดการตรวจสำเร็จ",
		"milestone": ms,
	})
}

// DeleteMilestone deletes a single milestone scoped by term_id
func DeleteMilestone(c *fiber.Ctx) error {
	termID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}
	milestoneIDStr := c.Params("milestoneId")
	milestoneID, err := uuid.Parse(milestoneIDStr)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid milestone id"})
	}

	res := database.DB.Where("id = ? AND term_id = ?", milestoneID, termID).Delete(&models.VerificationMilestone{})
	if res.Error != nil {
		return internalError(c, 500, "ไม่สามารถลบกำหนดการตรวจได้", res.Error)
	}
	if res.RowsAffected == 0 {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบกำหนดการตรวจในภาคเรียนนี้"})
	}

	return c.JSON(fiber.Map{"message": "ลบกำหนดการตรวจสำเร็จ"})
}

// ResetMilestones regenerates standard 3 rounds for a term
func ResetMilestones(c *fiber.Ctx) error {
	id := c.Params("id")
	termID, err := uuid.Parse(id)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid term id"})
	}

	var term models.AcademicTerm
	if err := database.DB.Where("id = ?", termID).First(&term).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบข้อมูลปีการศึกษา"})
	}

	start := term.StartDate
	end := term.EndDate
	if start.IsZero() {
		start = time.Now()
	}
	if end.IsZero() {
		end = start.AddDate(0, 5, 0)
	}

	milestones := []models.VerificationMilestone{
		{
			ID:               uuid.New(),
			TermID:           termID,
			Round:            1,
			Title:            "ตรวจครั้งที่ 1 (ก่อนกลางภาค)",
			TeacherDeadline:  start.AddDate(0, 1, 15),
			AcademicDeadline: start.AddDate(0, 1, 22),
		},
		{
			ID:               uuid.New(),
			TermID:           termID,
			Round:            2,
			Title:            "ตรวจครั้งที่ 2 (กลางภาค)",
			TeacherDeadline:  start.AddDate(0, 2, 20),
			AcademicDeadline: start.AddDate(0, 2, 27),
		},
		{
			ID:               uuid.New(),
			TermID:           termID,
			Round:            3,
			Title:            "ตรวจครั้งที่ 3 (หลังกลางภาค/ปลายภาค) + ส่ง SGS",
			TeacherDeadline:  end.AddDate(0, 0, -10),
			AcademicDeadline: end,
		},
	}

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("term_id = ?", termID).Delete(&models.VerificationMilestone{}).Error; err != nil {
			return err
		}
		return tx.Create(&milestones).Error
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถรีเซ็ตกำหนดการตรวจได้", err)
	}

	return c.JSON(fiber.Map{
		"message":    "รีเซ็ตเป็น 3 ระยะมาตรฐานสำเร็จ",
		"milestones": milestones,
	})
}

// resolveAdvisorRoomScope determines the advisor's accessible rooms and whether they can view all rooms.
func resolveAdvisorRoomScope(user *models.User, allRoomIDs []string, assignedRoomIDs []string) ([]string, bool) {
	if allRoomIDs == nil {
		allRoomIDs = make([]string, 0)
	}
	if user != nil && middleware.IsAcademicOrAbove(user) {
		return allRoomIDs, true
	}
	if assignedRoomIDs == nil {
		assignedRoomIDs = make([]string, 0)
	}
	return assignedRoomIDs, false
}

// canAccessAdvisorRoom checks whether a user is allowed to view a room's advisor dashboard.
func canAccessAdvisorRoom(user *models.User, advisors []models.RoomAdvisor) bool {
	if user == nil {
		return false
	}
	if middleware.IsAcademicOrAbove(user) {
		return true
	}
	for _, a := range advisors {
		if a.UserID == user.ID {
			return true
		}
	}
	return false
}

// GetAdvisorRooms returns rooms assigned to the logged-in advisory teacher and all rooms
func GetAdvisorRooms(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)

	// Always get all rooms ordered
	var allRooms []models.Room
	database.DB.Order("grade_level asc, room_number asc").Find(&allRooms)
	allRoomIDs := make([]string, 0, len(allRooms))
	for _, r := range allRooms {
		allRoomIDs = append(allRoomIDs, r.ID)
	}

	userAssignedIDs := make([]string, 0)
	if user != nil && !middleware.IsAcademicOrAbove(user) {
		var advisors []models.RoomAdvisor
		database.DB.Where("user_id = ?", user.ID).Find(&advisors)
		for _, a := range advisors {
			userAssignedIDs = append(userAssignedIDs, a.RoomID)
		}
	}

	assignedRooms, canViewAllRooms := resolveAdvisorRoomScope(user, allRoomIDs, userAssignedIDs)

	return c.JSON(fiber.Map{
		"rooms":           allRoomIDs,
		"assignedRooms":   assignedRooms,
		"allRooms":        allRoomIDs,
		"canViewAllRooms": canViewAllRooms,
	})
}

// GetAdvisorRoomDashboard returns roster, attendance overview, and grade statistics for a room
func GetAdvisorRoomDashboard(c *fiber.Ctx) error {
	roomID := c.Params("roomId")
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var room models.Room
	if err := database.DB.Where("id = ?", roomID).First(&room).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "Room not found"})
	}

	var advisors []models.RoomAdvisor
	database.DB.Preload("User").Where("room_id = ?", roomID).Order("advisor_order asc").Find(&advisors)

	if !canAccessAdvisorRoom(user, advisors) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
			"error": "Forbidden: ท่านไม่ได้รับมอบหมายให้เป็นครูที่ปรึกษาประจำห้องนี้",
		})
	}

	var students []models.Student
	database.DB.Where("room_id = ?", roomID).Order("seat_no asc").Find(&students)
	if !middleware.IsAcademicOrAbove(user) {
		for i := range students {
			students[i].NationalID = ""
		}
	}

	// Summary statistics
	totalStudents := len(students)
	activeStudents := 0
	langGroups := make(map[string]int)
	electiveGroups := make(map[string]int)

	for _, s := range students {
		if s.Status == "ACTIVE" {
			activeStudents++
		}
		if s.LanguageGroup != "" {
			langGroups[s.LanguageGroup]++
		}
		if s.ElectiveGroup != "" {
			electiveGroups[s.ElectiveGroup]++
		}
	}

	return c.JSON(fiber.Map{
		"room":           room,
		"advisors":       advisors,
		"totalStudents":  totalStudents,
		"activeStudents": activeStudents,
		"languageGroups": langGroups,
		"electiveGroups": electiveGroups,
		"students":       students,
	})
}
