package handlers

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/models"
	"newtea-backend/internal/services"
	"newtea-backend/internal/utils"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	DemoStudentCodePrefix        = "99"
	DemoCourseNamePrefix         = "[TEST]"
	ResetProductionConfirmPhrase = "RESET-NEWTEA"
)

var demoAccountSpecs = []struct {
	Email      string
	Name       string
	Role       string
	Department string
}{
	{
		Email:      "demo.teacher1@tn.ac.th",
		Name:       "ครูทดสอบ หนึ่ง",
		Role:       "TEACHER",
		Department: "กลุ่มสาระการเรียนรู้คณิตศาสตร์",
	},
	{
		Email:      "demo.teacher2@tn.ac.th",
		Name:       "ครูทดสอบ สอง",
		Role:       "TEACHER",
		Department: "กลุ่มสาระการเรียนรู้วิทยาศาสตร์และเทคโนโลยี",
	},
	{
		Email:      "demo.depthead@tn.ac.th",
		Name:       "หัวหน้ากลุ่มสาระฯ ทดสอบ",
		Role:       "DEPT_HEAD",
		Department: "กลุ่มสาระการเรียนรู้คณิตศาสตร์",
	},
	{
		Email:      "demo.advisor@tn.ac.th",
		Name:       "ครูที่ปรึกษา ทดสอบ",
		Role:       "ADVISOR",
		Department: "กลุ่มสาระการเรียนรู้ภาษาไทย",
	},
}

var demoCourseCodes = []string{"ค99101", "ว99101", "ท99101", "ญ99201"}

// IsDemoEmail checks whether an email belongs to the deterministic demo accounts list
func IsDemoEmail(email string) bool {
	trimmed := strings.ToLower(strings.TrimSpace(email))
	for _, spec := range demoAccountSpecs {
		if trimmed == spec.Email {
			return true
		}
	}
	return false
}

// IsDemoStudentCode checks whether a student code is a 6-digit demo student code (990001-999999)
func IsDemoStudentCode(code string) bool {
	trimmed := strings.TrimSpace(code)
	if len(trimmed) != 6 || !strings.HasPrefix(trimmed, DemoStudentCodePrefix) {
		return false
	}
	for i := 0; i < len(trimmed); i++ {
		if trimmed[i] < '0' || trimmed[i] > '9' {
			return false
		}
	}
	return true
}

// IsDemoCourse checks whether a course is a seeded demo course
func IsDemoCourse(courseCode, courseName string) bool {
	if strings.HasPrefix(strings.TrimSpace(courseName), DemoCourseNamePrefix) {
		return true
	}
	trimmedCode := strings.TrimSpace(courseCode)
	for _, dc := range demoCourseCodes {
		if trimmedCode == dc {
			return true
		}
	}
	return false
}

type ReadinessCheck struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Status string `json:"status"` // "pass" | "warn" | "fail"
	Detail string `json:"detail"`
}

type ResetProductionInput struct {
	ConfirmText    string `json:"confirmText"`
	ResetCourses   bool   `json:"resetCourses"`
	ResetStudents  bool   `json:"resetStudents"`
	ResetAdvisors  bool   `json:"resetAdvisors"`
	ResetTerms     bool   `json:"resetTerms"`
	ResetNonAdmins bool   `json:"resetNonAdmins"`
}

// ValidateResetProductionRequest validates confirmation text and scope dependencies
func ValidateResetProductionRequest(confirmText string, scopes ResetProductionInput) error {
	if strings.TrimSpace(confirmText) != ResetProductionConfirmPhrase {
		return fmt.Errorf("กรุณาพิมพ์ข้อความยืนยัน %s ให้ถูกต้อง", ResetProductionConfirmPhrase)
	}
	if !scopes.ResetCourses && !scopes.ResetStudents && !scopes.ResetAdvisors && !scopes.ResetTerms && !scopes.ResetNonAdmins {
		return fmt.Errorf("กรุณาเลือกอย่างน้อย 1 รายการที่ต้องการล้างข้อมูล")
	}
	if scopes.ResetTerms && !scopes.ResetCourses {
		return fmt.Errorf("การล้างภาคเรียนจำเป็นต้องเลือกล้างรายวิชาและคะแนนควบคู่กัน")
	}
	return nil
}

func checkUploadDirWritable(dir string) bool {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return false
	}
	probePath := filepath.Join(dir, fmt.Sprintf(".write_probe_%d", time.Now().UnixNano()))
	if err := os.WriteFile(probePath, []byte("ok"), 0600); err != nil {
		return false
	}
	_ = os.Remove(probePath)
	return true
}

// GetTestingStatus returns database counters, demo counts, and Go-Live readiness checks
func GetTestingStatus(c *fiber.Ctx) error {
	var totalUsers, totalStudents, totalCourses, totalEnrollments, totalScores, totalVerifications, totalTerms, totalAdvisors, totalRooms int64
	database.DB.Model(&models.User{}).Count(&totalUsers)
	database.DB.Model(&models.Student{}).Count(&totalStudents)
	database.DB.Model(&models.Course{}).Count(&totalCourses)
	database.DB.Model(&models.CourseEnrollment{}).Count(&totalEnrollments)
	database.DB.Model(&models.StudentScore{}).Count(&totalScores)
	database.DB.Model(&models.CourseVerification{}).Count(&totalVerifications)
	database.DB.Model(&models.AcademicTerm{}).Count(&totalTerms)
	database.DB.Model(&models.RoomAdvisor{}).Count(&totalAdvisors)
	database.DB.Model(&models.Room{}).Count(&totalRooms)

	demoEmails := make([]string, len(demoAccountSpecs))
	for i, s := range demoAccountSpecs {
		demoEmails[i] = s.Email
	}

	var demoUsers, demoStudents, demoCourses, demoEnrollments int64
	database.DB.Model(&models.User{}).Where("LOWER(email) IN (?)", demoEmails).Count(&demoUsers)
	database.DB.Model(&models.Student{}).Where("student_code ~ '^99[0-9]{4}$'").Count(&demoStudents)
	database.DB.Model(&models.Course{}).Where("course_name LIKE ? OR course_code IN (?)", DemoCourseNamePrefix+"%", demoCourseCodes).Count(&demoCourses)

	var demoCourseIDs []uuid.UUID
	database.DB.Model(&models.Course{}).Where("course_name LIKE ? OR course_code IN (?)", DemoCourseNamePrefix+"%", demoCourseCodes).Pluck("id", &demoCourseIDs)
	if len(demoCourseIDs) > 0 {
		database.DB.Model(&models.CourseEnrollment{}).Where("course_id IN (?)", demoCourseIDs).Count(&demoEnrollments)
	}

	var activeTerm models.AcademicTerm
	hasActiveTerm := database.DB.Where("is_active = ?", true).First(&activeTerm).Error == nil
	var milestoneCount int64
	if hasActiveTerm {
		database.DB.Model(&models.VerificationMilestone{}).Where("term_id = ?", activeTerm.ID).Count(&milestoneCount)
	}

	var criteriaSetting models.SystemSetting
	hasCriteria := database.DB.Where("key = ?", "assessment_criteria").First(&criteriaSetting).Error == nil

	dbOK := false
	if sqlDB, err := database.DB.DB(); err == nil && sqlDB.Ping() == nil {
		dbOK = true
	}

	uploadBase := strings.TrimSpace(os.Getenv("UPLOAD_DIR"))
	if uploadBase == "" {
		uploadBase = "./uploads"
	}
	uploadsOK := checkUploadDirWritable(filepath.Join(uploadBase, "courses")) &&
		checkUploadDirWritable(filepath.Join(uploadBase, "branding"))

	checks := []ReadinessCheck{
		{
			ID:     "database",
			Label:  "การเชื่อมต่อฐานข้อมูล PostgreSQL",
			Status: map[bool]string{true: "pass", false: "fail"}[dbOK],
			Detail: map[bool]string{true: "เชื่อมต่อฐานข้อมูลพร้อมใช้งานปกติ", false: "ไม่สามารถ Ping ฐานข้อมูลได้"}[dbOK],
		},
		{
			ID:     "rooms",
			Label:  "โครงสร้างห้องเรียนมาตรฐาน (48 ห้อง)",
			Status: map[bool]string{true: "pass", false: "warn"}[totalRooms >= 48],
			Detail: fmt.Sprintf("พบข้อมูลห้องเรียนในระบบ %d ห้อง", totalRooms),
		},
		{
			ID:     "active_term",
			Label:  "ภาคเรียนปัจจุบันที่เปิดใช้งาน",
			Status: map[bool]string{true: "pass", false: "warn"}[hasActiveTerm],
			Detail: func() string {
				if hasActiveTerm {
					return fmt.Sprintf("เปิดใช้งานปีการศึกษา %d ภาคเรียนที่ %d", activeTerm.Year, activeTerm.Semester)
				}
				return "ยังไม่ได้ตั้งค่าภาคเรียนปัจจุบัน (กรุณาตั้งค่าที่เมนู ปีการศึกษา & เดดไลน์)"
			}(),
		},
		{
			ID:     "milestones",
			Label:  "กำหนดการส่งตรวจคะแนน 3 ระยะ (TEA68)",
			Status: map[bool]string{true: "pass", false: "warn"}[hasActiveTerm && milestoneCount >= 3],
			Detail: fmt.Sprintf("กำหนดการตรวจในภาคเรียนปัจจุบัน %d / 3 ระยะ", milestoneCount),
		},
		{
			ID:     "uploads",
			Label:  "สิทธิ์เขียนโฟลเดอร์เก็บไฟล์แนบ (Uploads)",
			Status: map[bool]string{true: "pass", false: "fail"}[uploadsOK],
			Detail: map[bool]string{true: "สามารถเขียนและลบไฟล์แนบ ปพ.5 และโลโก้ได้ปกติ", false: "ไม่สามารถเขียนไฟล์ในโฟลเดอร์ uploads ได้"}[uploadsOK],
		},
		{
			ID:     "criteria",
			Label:  "เกณฑ์การประเมิน 3 ด้าน",
			Status: map[bool]string{true: "pass", false: "warn"}[hasCriteria],
			Detail: map[bool]string{true: "ตั้งค่าเกณฑ์การประเมิน 3 ด้านเรียบร้อยแล้ว", false: "ใช้ค่าเกณฑ์มาตรฐานเริ่มต้น (แนะนำให้ตรวจสอบที่เมนูตั้งค่าระบบ)"}[hasCriteria],
		},
		{
			ID:     "demo_clean",
			Label:  "ความสะอาดของข้อมูลทดสอบก่อนใช้งานจริง",
			Status: map[bool]string{true: "pass", false: "warn"}[demoUsers == 0 && demoStudents == 0 && demoCourses == 0],
			Detail: func() string {
				if demoUsers == 0 && demoStudents == 0 && demoCourses == 0 {
					return "ไม่มีข้อมูลทดสอบจำลองค้างอยู่ในระบบ"
				}
				return fmt.Sprintf("พบข้อมูลทดสอบค้างอยู่ (บัญชี %d, นักเรียน %d, รายวิชา %d) — ควรล้างก่อนเปิดใช้งานจริง", demoUsers, demoStudents, demoCourses)
			}(),
		},
	}

	var activeTermPayload interface{}
	if hasActiveTerm {
		activeTermPayload = activeTerm
	}

	return c.JSON(fiber.Map{
		"counts": fiber.Map{
			"users":         totalUsers,
			"students":      totalStudents,
			"courses":       totalCourses,
			"enrollments":   totalEnrollments,
			"scores":        totalScores,
			"verifications": totalVerifications,
			"terms":         totalTerms,
			"advisors":      totalAdvisors,
			"rooms":         totalRooms,
		},
		"demoCounts": fiber.Map{
			"users":       demoUsers,
			"students":    demoStudents,
			"courses":     demoCourses,
			"enrollments": demoEnrollments,
		},
		"activeTerm": activeTermPayload,
		"checks":     checks,
	})
}

type demoCredentialDTO struct {
	Email             string `json:"email"`
	Name              string `json:"name"`
	Role              string `json:"role"`
	Department        string `json:"department"`
	TemporaryPassword string `json:"temporaryPassword"`
}

// SeedDemoData creates an isolated, clearly tagged demo dataset for Academic Affairs UAT
func SeedDemoData(c *fiber.Ctx) error {
	// Pre-generate & hash temporary passwords outside DB transaction
	creds := make([]demoCredentialDTO, len(demoAccountSpecs))
	hashes := make([]string, len(demoAccountSpecs))
	for i, spec := range demoAccountSpecs {
		pw, err := utils.GenerateRandomPassword(12)
		if err != nil {
			return internalError(c, 500, "ไม่สามารถสร้างรหัสผ่านทดสอบได้", err)
		}
		h, err := utils.HashPassword(pw)
		if err != nil {
			return internalError(c, 500, "ไม่สามารถเข้ารหัสรหัสผ่านทดสอบได้", err)
		}
		creds[i] = demoCredentialDTO{
			Email:             spec.Email,
			Name:              spec.Name,
			Role:              spec.Role,
			Department:        spec.Department,
			TemporaryPassword: pw,
		}
		hashes[i] = h
	}

	var createdCourses, createdStudents, createdUsers int

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		// 1. Ensure rooms 4.1 and 4.2 exist
		for _, r := range []struct {
			id  string
			num int
		}{{"4.1", 1}, {"4.2", 2}} {
			if err := tx.FirstOrCreate(&models.Room{}, models.Room{
				ID:         r.id,
				GradeLevel: 4,
				RoomNumber: r.num,
			}).Error; err != nil {
				return err
			}
		}

		// 2. Ensure active term + 3 milestones exist
		var activeTerm models.AcademicTerm
		if err := tx.Where("is_active = ?", true).First(&activeTerm).Error; err != nil {
			now := time.Now()
			activeTerm = models.AcademicTerm{
				ID:        uuid.New(),
				Year:      2569,
				Semester:  1,
				IsActive:  true,
				StartDate: now,
				EndDate:   now.AddDate(0, 5, 0),
			}
			if err := tx.Where("year = ? AND semester = ?", 2569, 1).FirstOrCreate(&activeTerm).Error; err != nil {
				return err
			}
			if !activeTerm.IsActive {
				_ = tx.Model(&models.AcademicTerm{}).Where("id = ?", activeTerm.ID).Update("is_active", true).Error
				activeTerm.IsActive = true
			}
		}

		var msCount int64
		tx.Model(&models.VerificationMilestone{}).Where("term_id = ?", activeTerm.ID).Count(&msCount)
		if msCount == 0 {
			now := time.Now()
			milestones := []models.VerificationMilestone{
				{ID: uuid.New(), TermID: activeTerm.ID, Round: 1, Title: "ระยะที่ 1: คะแนนก่อนกลางภาค", TeacherDeadline: now.AddDate(0, 1, 0), AcademicDeadline: now.AddDate(0, 1, 7)},
				{ID: uuid.New(), TermID: activeTerm.ID, Round: 2, Title: "ระยะที่ 2: คะแนนกลางภาค", TeacherDeadline: now.AddDate(0, 2, 0), AcademicDeadline: now.AddDate(0, 2, 7)},
				{ID: uuid.New(), TermID: activeTerm.ID, Round: 3, Title: "ระยะที่ 3: คะแนนปลายภาคและ ปพ.5", TeacherDeadline: now.AddDate(0, 4, 0), AcademicDeadline: now.AddDate(0, 4, 7)},
			}
			if err := tx.Create(&milestones).Error; err != nil {
				return err
			}
		}

		// 3. Upsert 4 demo users + Better Auth credential accounts
		demoUserIDs := make(map[string]string, len(demoAccountSpecs))
		now := time.Now()
		for i, spec := range demoAccountSpecs {
			var u models.User
			err := tx.Where("LOWER(email) = ?", spec.Email).First(&u).Error
			if err == gorm.ErrRecordNotFound {
				u = models.User{
					ID:            uuid.New().String(),
					Email:         spec.Email,
					Name:          spec.Name,
					EmailVerified: true,
					Role:          spec.Role,
					Department:    spec.Department,
					PasswordHash:  hashes[i],
					CreatedAt:     now,
					UpdatedAt:     now,
				}
				if err := tx.Create(&u).Error; err != nil {
					return err
				}
				createdUsers++
			} else if err == nil {
				u.Name = spec.Name
				u.Role = spec.Role
				u.Department = spec.Department
				u.PasswordHash = hashes[i]
				u.UpdatedAt = now
				if err := tx.Save(&u).Error; err != nil {
					return err
				}
			} else {
				return err
			}

			var acc models.Account
			accErr := tx.Where("user_id = ? AND provider_id = ?", u.ID, "credential").First(&acc).Error
			if accErr == gorm.ErrRecordNotFound {
				acc = models.Account{
					ID:         uuid.New().String(),
					UserID:     u.ID,
					AccountID:  u.ID,
					ProviderID: "credential",
					Password:   hashes[i],
					CreatedAt:  now,
					UpdatedAt:  now,
				}
				if err := tx.Create(&acc).Error; err != nil {
					return err
				}
			} else if accErr == nil {
				acc.Password = hashes[i]
				acc.UpdatedAt = now
				if err := tx.Save(&acc).Error; err != nil {
					return err
				}
			}
			demoUserIDs[spec.Email] = u.ID
		}

		// Assign demo.advisor to room 4.1 if order 3 (or 1) is free and not already assigned
		if advID := demoUserIDs["demo.advisor@tn.ac.th"]; advID != "" {
			var advCount int64
			tx.Model(&models.RoomAdvisor{}).Where("room_id = ? AND user_id = ?", "4.1", advID).Count(&advCount)
			if advCount == 0 {
				for _, ord := range []int{3, 2, 1} {
					var occ int64
					tx.Model(&models.RoomAdvisor{}).Where("room_id = ? AND advisor_order = ?", "4.1", ord).Count(&occ)
					if occ == 0 {
						_ = tx.Create(&models.RoomAdvisor{
							ID:           uuid.New(),
							RoomID:       "4.1",
							UserID:       advID,
							AdvisorOrder: ord,
						}).Error
						break
					}
				}
			}
		}

		// 4. Create 30 demo students (990001-990030 across 4.1 & 4.2)
		langs := []string{"ญี่ปุ่น", "จีน", "ฝรั่งเศส"}
		electives := []string{"ฟุตบอล", "ทัศนศิลป์", "ดนตรีสากล"}
		demoFirstNamesM := []string{"กิตติ", "ณัฐพล", "ธนกร", "ปวริศ", "พีรพัฒน์", "ภูริช", "วรเมธ", "ศุภกร"}
		demoFirstNamesF := []string{"กัญญา", "ชนิกานต์", "ณัฐธิดา", "ธัญชนก", "ปิยะธิดา", "พรพิมล", "วริศรา"}
		demoLastNames := []string{"ใจดีทดสอบ", "เรียนเก่งทดสอบ", "ขยันยิ่งทดสอบ", "มั่นคงทดสอบ", "พัฒนาทดสอบ"}

		demoStudents := make([]models.Student, 0, 30)
		for idx := 0; idx < 30; idx++ {
			code := fmt.Sprintf("99%04d", idx+1)
			roomID := "4.1"
			if idx >= 15 {
				roomID = "4.2"
			}
			isMale := (idx % 15) < 7
			prefix := "นางสาว"
			firstName := demoFirstNamesF[(idx)%len(demoFirstNamesF)]
			if isMale {
				prefix = "นาย"
				firstName = demoFirstNamesM[(idx)%len(demoFirstNamesM)]
			}
			lastName := demoLastNames[idx%len(demoLastNames)]
			status := "ACTIVE"
			if idx == 14 {
				status = "TRANSFERRED" // 990015 in room 4.1 for testing inactive display
			}

			var st models.Student
			err := tx.Where("student_code = ?", code).First(&st).Error
			if err == gorm.ErrRecordNotFound {
				st = models.Student{
					ID:            uuid.New(),
					StudentCode:   code,
					Prefix:        prefix,
					FirstName:     firstName,
					LastName:      lastName,
					RoomID:        roomID,
					SeatNo:        (idx % 15) + 1,
					LanguageGroup: langs[idx%len(langs)],
					ElectiveGroup: electives[idx%len(electives)],
					Status:        status,
				}
				if err := tx.Create(&st).Error; err != nil {
					return err
				}
				createdStudents++
			} else if err != nil {
				return err
			}
			demoStudents = append(demoStudents, st)
		}

		if _, err := services.ReindexRoomSeatNumbersBySGS(tx, "4.1"); err != nil {
			return err
		}
		if _, err := services.ReindexRoomSeatNumbersBySGS(tx, "4.2"); err != nil {
			return err
		}
		// Reload students to get updated SGS seat numbers
		if err := tx.Where("student_code ~ '^99[0-9]{4}$'").Find(&demoStudents).Error; err != nil {
			return err
		}

		// 5. Create 4 demo courses covering all workflows
		t1ID := demoUserIDs["demo.teacher1@tn.ac.th"]
		t2ID := demoUserIDs["demo.teacher2@tn.ac.th"]

		type demoCourseSpec struct {
			code       string
			name       string
			dept       string
			credits    float64
			totalHours int
			groupType  string
			roomsJSON  string
			subgroup   string
			primaryID  string
			coTeacher  string
			coTeachRm  string
			primRm     string
			populate   bool
			r1Sub      bool
			r1Dept     string
			r1Acad     string
			r1Unlock   bool
		}

		courseSpecs := []demoCourseSpec{
			{
				code:       "ค99101",
				name:       "[TEST] คณิตศาสตร์พื้นฐาน 1",
				dept:       "กลุ่มสาระการเรียนรู้คณิตศาสตร์",
				credits:    1.5,
				totalHours: 60,
				groupType:  "ALL_ROOMS",
				roomsJSON:  `["4.1","4.2"]`,
				primaryID:  t1ID,
				primRm:     `["4.1"]`,
				coTeacher:  t2ID,
				coTeachRm:  `["4.2"]`,
				populate:   true,
			},
			{
				code:       "ว99101",
				name:       "[TEST] วิทยาศาสตร์กายภาพ",
				dept:       "กลุ่มสาระการเรียนรู้วิทยาศาสตร์และเทคโนโลยี",
				credits:    1.0,
				totalHours: 40,
				groupType:  "SPECIFIC_ROOMS",
				roomsJSON:  `["4.1"]`,
				primaryID:  t2ID,
				primRm:     `["4.1"]`,
				r1Sub:      true,
				r1Dept:     "PENDING",
				r1Acad:     "PENDING",
			},
			{
				code:       "ท99101",
				name:       "[TEST] ภาษาไทยพื้นฐาน",
				dept:       "กลุ่มสาระการเรียนรู้ภาษาไทย",
				credits:    1.0,
				totalHours: 40,
				groupType:  "SPECIFIC_ROOMS",
				roomsJSON:  `["4.1"]`,
				primaryID:  t1ID,
				primRm:     `["4.1"]`,
				r1Sub:      true,
				r1Dept:     "APPROVED",
				r1Acad:     "PENDING",
				r1Unlock:   true,
			},
			{
				code:       "ญ99201",
				name:       "[TEST] ภาษาญี่ปุ่นเพื่อการสื่อสาร",
				dept:       "กลุ่มสาระการเรียนรู้ภาษาต่างประเทศ",
				credits:    1.0,
				totalHours: 40,
				groupType:  "LANGUAGE_GROUP",
				roomsJSON:  `["4.1","4.2"]`,
				subgroup:   "ญี่ปุ่น",
				primaryID:  t1ID,
				primRm:     `["4.1","4.2"]`,
			},
		}

		// Target score profiles for ค99101 to test 4..0, ร, มส (<80% att)
		targetTotals := []float64{92, 86, 81, 77, 73, 68, 63, 57, 52, 44, 38, 84, 71, 66}

		for _, cs := range courseSpecs {
			var existing models.Course
			if err := tx.Where("term_id = ? AND course_code = ?", activeTerm.ID, cs.code).First(&existing).Error; err == nil {
				continue // Already seeded
			}

			course := models.Course{
				ID:                   uuid.New(),
				TermID:               activeTerm.ID,
				CourseCode:           cs.code,
				CourseName:           cs.name,
				Credits:              cs.credits,
				TotalHours:           cs.totalHours,
				AttendanceMaxPeriod1: float64(cs.totalHours) / 2.0,
				AttendanceMaxPeriod2: float64(cs.totalHours) / 2.0,
				CourseType:           "BASIC",
				Department:           cs.dept,
				Description:          "รายวิชาจำลองสำหรับทดสอบระบบ NewTEA (สามารถลบออกได้ด้วยปุ่มล้างข้อมูลทดสอบ)",
				TargetGroupType:      cs.groupType,
				TargetRooms:          cs.roomsJSON,
				TargetSubgroup:       cs.subgroup,
				CreatedByID:          cs.primaryID,
			}
			if err := tx.Create(&course).Error; err != nil {
				return err
			}
			createdCourses++

			// Assign teachers
			if err := tx.Create(&models.CourseTeacher{
				ID:            uuid.New(),
				CourseID:      course.ID,
				UserID:        cs.primaryID,
				IsPrimary:     true,
				AssignedRooms: cs.primRm,
			}).Error; err != nil {
				return err
			}
			if cs.coTeacher != "" {
				if err := tx.Create(&models.CourseTeacher{
					ID:            uuid.New(),
					CourseID:      course.ID,
					UserID:        cs.coTeacher,
					IsPrimary:     false,
					AssignedRooms: cs.coTeachRm,
				}).Error; err != nil {
					return err
				}
			}

			// Default score columns
			cols := GetDefaultScoreColumns(course.ID)
			if err := tx.Create(&cols).Error; err != nil {
				return err
			}

			// Enroll matching demo students
			if _, err := services.SyncCourseEnrollments(tx, course.ID); err != nil {
				return err
			}

			// Populate realistic scores on ค99101
			if cs.populate {
				var enrollments []models.CourseEnrollment
				if err := tx.Where("course_id = ?", course.ID).Order("room_id asc, seat_no asc").Find(&enrollments).Error; err != nil {
					return err
				}
				scoresToInsert := make([]models.StudentScore, 0, len(enrollments)*len(cols))
				for eIdx, en := range enrollments {
					targetPct := targetTotals[eIdx%len(targetTotals)]
					attPct := 100.0
					attP1 := course.AttendanceMaxPeriod1
					attP2 := course.AttendanceMaxPeriod2
					specialGrade := ""

					// Create 1 มส (<80% attendance) and 1 ร case for At-Risk report
					if eIdx == 10 {
						attP1 = 10
						attP2 = 10
						attPct = 33.3
						specialGrade = "มส"
					} else if eIdx == 11 {
						specialGrade = "ร"
					}

					for _, col := range cols {
						scVal := (targetPct / 100.0) * col.MaxScore
						scVal = float64(int(scVal*10)) / 10.0
						scoresToInsert = append(scoresToInsert, models.StudentScore{
							ID:            uuid.New(),
							EnrollmentID:  en.ID,
							ScoreColumnID: col.ID,
							Score:         scVal,
						})
					}

					grade := CalculateStandardGrade(targetPct)
					if specialGrade != "" {
						grade = "0"
					}
					desLevel := 3
					if targetPct < 50 || specialGrade != "" {
						desLevel = 1
					} else if targetPct < 60 {
						desLevel = 2
					}
					_ = tx.Model(&models.StudentEvaluation{}).Where("enrollment_id = ?", en.ID).Updates(map[string]interface{}{
						"attendance_hours_period1": attP1,
						"attendance_hours_period2": attP2,
						"attendance_hours":         int(attP1 + attP2),
						"attendance_percentage":    attPct,
						"total_score":              targetPct,
						"grade":                    grade,
						"special_grade":            specialGrade,
						"desirable_subscores":      GenerateDesirableSubscoresArray(desLevel),
						"desirable_grade":          desLevel,
						"reading_subscores":        GenerateSubscoresArray(5, desLevel),
						"reading_grade":            desLevel,
						"competency_subscores":     GenerateSubscoresArray(5, desLevel),
						"competency_grade":         desLevel,
					}).Error
				}
				if len(scoresToInsert) > 0 {
					if err := tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&scoresToInsert, 200).Error; err != nil {
						return err
					}
				}
			}

			// Create 3 verification rounds
			for r := 1; r <= 3; r++ {
				ver := models.CourseVerification{
					ID:             uuid.New(),
					CourseID:       course.ID,
					Round:          r,
					DeptHeadStatus: "PENDING",
					AcademicStatus: "PENDING",
				}
				if r == 1 && cs.r1Sub {
					subAt := now.Add(-2 * time.Hour)
					ver.TeacherSubmitted = true
					ver.TeacherSubmittedAt = &subAt
					ver.DeptHeadStatus = cs.r1Dept
					ver.AcademicStatus = cs.r1Acad
					if cs.r1Dept == "APPROVED" {
						revAt := now.Add(-1 * time.Hour)
						ver.DeptHeadReviewedAt = &revAt
					}
					if cs.r1Unlock {
						reqAt := now.Add(-30 * time.Minute)
						ver.UnlockRequested = true
						ver.UnlockReason = "ทดสอบคำขอปลดล็อกแก้ไขคะแนนหลังส่งตรวจ"
						ver.UnlockRequestedAt = &reqAt
					}
				}
				if err := tx.Create(&ver).Error; err != nil {
					return err
				}
			}
		}

		return nil
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถสร้างชุดข้อมูลทดสอบได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "สร้างชุดข้อมูลทดสอบสำหรับฝ่ายวิชาการเรียบร้อยแล้ว",
		"summary": fiber.Map{
			"createdUsers":    createdUsers,
			"createdStudents": createdStudents,
			"createdCourses":  createdCourses,
		},
		"demoCredentials": creds,
	})
}

// CleanDemoData removes ONLY tagged demo data without affecting real school records
func CleanDemoData(c *fiber.Ctx) error {
	currentUser := middleware.GetCurrentUser(c)
	callerID := ""
	if currentUser != nil {
		callerID = currentUser.ID
	}

	var deletedCourses, deletedStudents, deletedUsers, deletedAuditLogs int64
	var demoCourseIDs []uuid.UUID

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		// 1. Delete demo courses and their children
		if err := tx.Model(&models.Course{}).
			Where("course_name LIKE ? OR course_code IN (?)", DemoCourseNamePrefix+"%", demoCourseCodes).
			Pluck("id", &demoCourseIDs).Error; err != nil {
			return err
		}

		if len(demoCourseIDs) > 0 {
			var enrollIDs []uuid.UUID
			_ = tx.Model(&models.CourseEnrollment{}).Where("course_id IN (?)", demoCourseIDs).Pluck("id", &enrollIDs).Error
			if len(enrollIDs) > 0 {
				if err := tx.Where("enrollment_id IN (?)", enrollIDs).Delete(&models.StudentScore{}).Error; err != nil {
					return err
				}
				if err := tx.Where("enrollment_id IN (?)", enrollIDs).Delete(&models.StudentEvaluation{}).Error; err != nil {
					return err
				}
				if err := tx.Where("id IN (?)", enrollIDs).Delete(&models.CourseEnrollment{}).Error; err != nil {
					return err
				}
			}
			_ = tx.Where("course_id IN (?)", demoCourseIDs).Delete(&models.ScoreColumn{}).Error
			_ = tx.Where("course_id IN (?)", demoCourseIDs).Delete(&models.CourseVerification{}).Error
			_ = tx.Where("course_id IN (?)", demoCourseIDs).Delete(&models.CourseTeacher{}).Error
			res := tx.Where("id IN (?)", demoCourseIDs).Delete(&models.Course{})
			if res.Error != nil {
				return res.Error
			}
			deletedCourses = res.RowsAffected
		}

		// 2. Delete demo students (990001-999999) + their enrollments & audit logs
		var demoStudentIDs []uuid.UUID
		var affectedRooms []string
		_ = tx.Model(&models.Student{}).Where("student_code ~ '^99[0-9]{4}$'").Distinct("room_id").Pluck("room_id", &affectedRooms).Error
		if err := tx.Model(&models.Student{}).Where("student_code ~ '^99[0-9]{4}$'").Pluck("id", &demoStudentIDs).Error; err != nil {
			return err
		}

		if len(demoStudentIDs) > 0 {
			var stEnrollIDs []uuid.UUID
			_ = tx.Model(&models.CourseEnrollment{}).Where("student_id IN (?)", demoStudentIDs).Pluck("id", &stEnrollIDs).Error
			if len(stEnrollIDs) > 0 {
				_ = tx.Where("enrollment_id IN (?)", stEnrollIDs).Delete(&models.StudentScore{}).Error
				_ = tx.Where("enrollment_id IN (?)", stEnrollIDs).Delete(&models.StudentEvaluation{}).Error
				_ = tx.Where("id IN (?)", stEnrollIDs).Delete(&models.CourseEnrollment{}).Error
			}
			res := tx.Where("id IN (?)", demoStudentIDs).Delete(&models.Student{})
			if res.Error != nil {
				return res.Error
			}
			deletedStudents = res.RowsAffected
		}

		logRes := tx.Where("student_id ~ '^99[0-9]{4}$'").Delete(&models.StudentAuditLog{})
		deletedAuditLogs = logRes.RowsAffected

		// Reindex rooms that had demo students so real students remain 1..N
		for _, r := range affectedRooms {
			if _, err := services.ReindexRoomSeatNumbersBySGS(tx, r); err != nil {
				return err
			}
		}

		// 3. Delete demo users (never caller)
		demoEmails := make([]string, len(demoAccountSpecs))
		for i, s := range demoAccountSpecs {
			demoEmails[i] = s.Email
		}
		var demoUserIDs []string
		_ = tx.Model(&models.User{}).Where("LOWER(email) IN (?) AND id <> ?", demoEmails, callerID).Pluck("id", &demoUserIDs).Error
		if len(demoUserIDs) > 0 {
			_ = tx.Where("user_id IN (?)", demoUserIDs).Delete(&models.RoomAdvisor{}).Error
			_ = tx.Where("user_id IN (?)", demoUserIDs).Delete(&models.CourseTeacher{}).Error
			_ = tx.Where("user_id IN (?)", demoUserIDs).Delete(&models.Session{}).Error
			_ = tx.Where("user_id IN (?)", demoUserIDs).Delete(&models.Account{}).Error
			res := tx.Where("id IN (?) AND NOT EXISTS (SELECT 1 FROM courses WHERE created_by_id = \"user\".id)", demoUserIDs).Delete(&models.User{})
			if res.Error != nil {
				return res.Error
			}
			deletedUsers = res.RowsAffected
		}

		return nil
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถล้างข้อมูลทดสอบได้", err)
	}

	// Clean up upload directories for deleted demo courses
	uploadBase := strings.TrimSpace(os.Getenv("UPLOAD_DIR"))
	if uploadBase == "" {
		uploadBase = "./uploads"
	}
	for _, cid := range demoCourseIDs {
		_ = os.RemoveAll(filepath.Join(uploadBase, "courses", cid.String()))
	}

	return c.JSON(fiber.Map{
		"message": "ล้างข้อมูลทดสอบจำลองเรียบร้อยแล้ว (ข้อมูลจริงไม่ได้รับผลกระทบ)",
		"deleted": fiber.Map{
			"courses":   deletedCourses,
			"students":  deletedStudents,
			"users":     deletedUsers,
			"auditLogs": deletedAuditLogs,
		},
	})
}

// ResetProductionData performs a scoped pre-production wipe (SUPER_ADMIN only).
// Preserves: SUPER_ADMIN accounts, current user, 48 classrooms, and system_settings.
func ResetProductionData(c *fiber.Ctx) error {
	currentUser := middleware.GetCurrentUser(c)
	if !middleware.IsSuperAdmin(currentUser) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
			"error": "Forbidden: เฉพาะผู้ดูแลระบบสูงสุด (SUPER_ADMIN) เท่านั้นที่สามารถล้างข้อมูลเตรียมขึ้นระบบจริงได้",
		})
	}

	var input ResetProductionInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}
	if err := ValidateResetProductionRequest(input.ConfirmText, input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": err.Error()})
	}

	var allCourseIDs []uuid.UUID
	deletedCounts := make(map[string]int64)

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if input.ResetCourses || input.ResetTerms {
			_ = tx.Model(&models.Course{}).Pluck("id", &allCourseIDs).Error
			_ = tx.Exec("DELETE FROM student_scores").Error
			_ = tx.Exec("DELETE FROM student_evaluations").Error
			_ = tx.Exec("DELETE FROM course_enrollments").Error
			_ = tx.Exec("DELETE FROM score_columns").Error
			_ = tx.Exec("DELETE FROM course_verifications").Error
			_ = tx.Exec("DELETE FROM course_teachers").Error
			res := tx.Exec("DELETE FROM courses")
			if res.Error != nil {
				return res.Error
			}
			deletedCounts["courses"] = res.RowsAffected
		}

		if input.ResetStudents {
			_ = tx.Exec("DELETE FROM student_scores").Error
			_ = tx.Exec("DELETE FROM student_evaluations").Error
			_ = tx.Exec("DELETE FROM course_enrollments").Error
			_ = tx.Exec("DELETE FROM student_audit_logs").Error
			res := tx.Exec("DELETE FROM students")
			if res.Error != nil {
				return res.Error
			}
			deletedCounts["students"] = res.RowsAffected
		}

		if input.ResetAdvisors {
			res := tx.Exec("DELETE FROM room_advisors")
			if res.Error != nil {
				return res.Error
			}
			deletedCounts["advisors"] = res.RowsAffected
		}

		if input.ResetTerms {
			_ = tx.Exec("DELETE FROM verification_milestones").Error
			res := tx.Exec("DELETE FROM academic_terms")
			if res.Error != nil {
				return res.Error
			}
			deletedCounts["terms"] = res.RowsAffected
		}

		if input.ResetNonAdmins {
			var targetUserIDs []string
			_ = tx.Model(&models.User{}).
				Where("UPPER(role) <> 'SUPER_ADMIN' AND id <> ? AND NOT EXISTS (SELECT 1 FROM courses WHERE created_by_id = \"user\".id)", currentUser.ID).
				Pluck("id", &targetUserIDs).Error
			if len(targetUserIDs) > 0 {
				_ = tx.Where("user_id IN (?)", targetUserIDs).Delete(&models.RoomAdvisor{}).Error
				_ = tx.Where("user_id IN (?)", targetUserIDs).Delete(&models.CourseTeacher{}).Error
				_ = tx.Where("user_id IN (?)", targetUserIDs).Delete(&models.Session{}).Error
				_ = tx.Where("user_id IN (?)", targetUserIDs).Delete(&models.Account{}).Error
				res := tx.Where("id IN (?)", targetUserIDs).Delete(&models.User{})
				if res.Error != nil {
					return res.Error
				}
				deletedCounts["users"] = res.RowsAffected
			}
		}

		// Record system reset audit log
		changedBy := fmt.Sprintf("%s (%s)", currentUser.Name, currentUser.Email)
		_ = tx.Create(&models.StudentAuditLog{
			ID:        uuid.New(),
			StudentID: "SYSTEM",
			Action:    "PRE_PRODUCTION_RESET",
			OldValue:  "-",
			NewValue: fmt.Sprintf("Reset scopes: courses=%v students=%v advisors=%v terms=%v nonAdmins=%v",
				input.ResetCourses, input.ResetStudents, input.ResetAdvisors, input.ResetTerms, input.ResetNonAdmins),
			ChangedBy: changedBy,
			ChangedAt: time.Now(),
		}).Error

		return nil
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถล้างข้อมูลระบบได้", err)
	}

	if input.ResetCourses || input.ResetTerms {
		uploadBase := strings.TrimSpace(os.Getenv("UPLOAD_DIR"))
		if uploadBase == "" {
			uploadBase = "./uploads"
		}
		for _, cid := range allCourseIDs {
			_ = os.RemoveAll(filepath.Join(uploadBase, "courses", cid.String()))
		}
	}

	return c.JSON(fiber.Map{
		"message": "ล้างข้อมูลเตรียมขึ้นระบบจริงเรียบร้อยแล้ว",
		"deleted": deletedCounts,
	})
}
