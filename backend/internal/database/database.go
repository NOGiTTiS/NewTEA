package database

import (
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"newtea-backend/internal/models"
	"newtea-backend/internal/utils"

	"github.com/google/uuid"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var DB *gorm.DB

func InitDB(databaseURL string) (*gorm.DB, error) {
	gormLogMode := logger.Info
	if strings.EqualFold(os.Getenv("ENVIRONMENT"), "production") {
		gormLogMode = logger.Warn
	}

	var db *gorm.DB
	var err error
	maxRetries := 10
	for attempt := 1; attempt <= maxRetries; attempt++ {
		db, err = gorm.Open(postgres.Open(databaseURL), &gorm.Config{
			Logger: logger.Default.LogMode(gormLogMode),
		})
		if err == nil {
			break
		}
		log.Printf("Database connection attempt %d/%d failed: %v. Retrying in 2 seconds...", attempt, maxRetries, err)
		time.Sleep(2 * time.Second)
	}
	if err != nil {
		return nil, fmt.Errorf("failed to connect to database after %d attempts: %w", maxRetries, err)
	}

	log.Println("Database connection established. Configuring connection pool...")

	sqlDB, err := db.DB()
	if err == nil {
		sqlDB.SetMaxOpenConns(25)
		sqlDB.SetMaxIdleConns(5)
		sqlDB.SetConnMaxLifetime(30 * time.Minute)
		sqlDB.SetConnMaxIdleTime(5 * time.Minute)
	}

	log.Println("Running auto migrations...")

	// Auto Migrate all models defined in spec
	err = db.AutoMigrate(
		&models.User{},
		&models.Session{},
		&models.Account{},
		&models.Verification{},
		&models.Room{},
		&models.RoomAdvisor{},
		&models.Student{},
		&models.AcademicTerm{},
		&models.VerificationMilestone{},
		&models.Course{},
		&models.CourseTeacher{},
		&models.CourseEnrollment{},
		&models.ScoreColumn{},
		&models.StudentScore{},
		&models.StudentEvaluation{},
		&models.CourseVerification{},
		&models.StudentAuditLog{},
		&models.SystemSetting{},
	)
	if err != nil {
		return nil, fmt.Errorf("failed to auto migrate database: %w", err)
	}

	log.Println("Database auto-migration completed successfully.")

	// Ensure courses text columns are text type (only run ALTER TABLE when column is not already text)
	for _, col := range []string{"structure_data", "description_files", "structure_files", "target_rooms"} {
		var dataType string
		if err := db.Raw(`SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'courses' AND column_name = ?`, col).Scan(&dataType).Error; err == nil && dataType != "" && dataType != "text" {
			if execErr := db.Exec(fmt.Sprintf("ALTER TABLE courses ALTER COLUMN %s TYPE text USING %s::text", col, col)).Error; execErr != nil {
				log.Printf("Warning: failed to alter courses.%s to text: %v", col, execErr)
			}
		}
	}
	if err := db.Exec("UPDATE courses SET structure_data = '' WHERE structure_data = '{}'").Error; err != nil {
		log.Printf("Warning: failed to normalize courses.structure_data: %v", err)
	}

	ensureProductionIndexes(db)

	// Seed standard 48 classrooms (4.1-4.16, 5.1-5.16, 6.1-6.16) if not exist
	seedInitialRooms(db)
	seedDefaultSettings(db)
	seedInitialAdmin(db)

	DB = db
	return db, nil
}

func ensureProductionIndexes(db *gorm.DB) {
	stmts := []string{
		`CREATE INDEX IF NOT EXISTS idx_students_status_room_seat ON students (status, room_id, seat_no)`,
		`CREATE INDEX IF NOT EXISTS idx_students_language_group ON students (language_group)`,
		`CREATE INDEX IF NOT EXISTS idx_students_elective_group ON students (elective_group)`,
		`CREATE INDEX IF NOT EXISTS idx_students_room_pattern ON students (room_id varchar_pattern_ops)`,
		`CREATE INDEX IF NOT EXISTS idx_courses_term_dept_code ON courses (term_id, department, course_code)`,
		`CREATE INDEX IF NOT EXISTS idx_courses_term_creator ON courses (term_id, created_by_id)`,
		`CREATE INDEX IF NOT EXISTS idx_enroll_course_room_seat ON course_enrollments (course_id, room_id, seat_no)`,
		`CREATE INDEX IF NOT EXISTS idx_score_cols_course_seq ON score_columns (course_id, sequence, created_at)`,
		`CREATE INDEX IF NOT EXISTS idx_eval_at_risk_partial ON student_evaluations (enrollment_id) WHERE grade = '0' OR special_grade IN ('ร', 'มส', 'มผ') OR attendance_percentage < 80`,
		`CREATE INDEX IF NOT EXISTS idx_audit_student_changed_desc ON student_audit_logs (student_id, changed_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_user_role ON "user" (role)`,
		`CREATE INDEX IF NOT EXISTS idx_user_department ON "user" (department)`,
		`CREATE INDEX IF NOT EXISTS idx_user_name ON "user" (name)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_user_email_lower ON "user" (LOWER(email))`,
		`CREATE INDEX IF NOT EXISTS idx_account_user_provider ON account (user_id, provider_id)`,
		`CREATE INDEX IF NOT EXISTS idx_session_user_expires ON session (user_id, expires_at)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_milestones_term_round ON verification_milestones (term_id, round)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_academic_terms_single_active ON academic_terms (is_active) WHERE is_active = true`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_room_advisors_room_user ON room_advisors (room_id, user_id)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_course_teachers_single_primary ON course_teachers (course_id) WHERE is_primary = true`,
	}
	for _, stmt := range stmts {
		if err := db.Exec(stmt).Error; err != nil {
			log.Printf("Warning: index migration statement skipped (%s): %v", stmt, err)
		}
	}
}

func seedDefaultSettings(db *gorm.DB) {
	defaultCriteriaJSON := `{
  "mode": "GRADE_BASED",
  "desirable": {
    "name": "คุณลักษณะอันพึงประสงค์",
    "itemCount": 8,
    "excellentMinGrade": 2.0,
    "goodMinGrade": 1.0,
    "passMinGrade": 0.0,
    "defaultLevel": 3
  },
  "reading": {
    "name": "การอ่าน คิดวิเคราะห์ และเขียน",
    "itemCount": 5,
    "excellentMinGrade": 2.0,
    "goodMinGrade": 1.0,
    "passMinGrade": 0.0,
    "defaultLevel": 3
  },
  "competency": {
    "name": "สมรรถนะสำคัญของผู้เรียน",
    "itemCount": 5,
    "excellentMinGrade": 2.0,
    "goodMinGrade": 1.0,
    "passMinGrade": 0.0,
    "defaultLevel": 3
  },
  "specialGradeRules": {
    "msLevel": 1,
    "rLevel": 1
  }
}`

	defaults := []models.SystemSetting{
		{
			Key:         "assessment_criteria",
			Value:       defaultCriteriaJSON,
			Description: "เกณฑ์การคำนวณการประเมิน 3 ด้านอัตโนมัติจากผลการเรียน",
		},
		{
			Key:         "system_name",
			Value:       "NewTEA - Triam Evaluation & Assessment",
			Description: "ชื่อระบบแสดงผลบนหัวเว็บและเอกสาร",
		},
		{
			Key:         "system_detail",
			Value:       "ระบบบันทึกผลการเรียนประจำรายวิชา โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ",
			Description: "รายละเอียดระบบแสดงต่อท้าย Title บนแท็บเบราว์เซอร์และคำอธิบายเว็บ",
		},
		{
			Key:         "school_name",
			Value:       "โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ",
			Description: "ชื่อสถานศึกษาแสดงในรายงานและ ปพ.5",
		},
		{
			Key:         "school_address",
			Value:       "ตำบลหัวรอ อำเภอเมืองพิษณุโลก จังหวัดพิษณุโลก",
			Description: "ที่อยู่สถานศึกษา",
		},
		{
			Key:         "director_name",
			Value:       "นายยงค์ยุทธ รุ่งแจ้ง",
			Description: "ชื่อ-สกุล ผู้อำนวยการโรงเรียนสำหรับลงนามในเอกสาร",
		},
		{
			Key:         "director_title",
			Value:       "ผู้อำนวยการโรงเรียนเตรียมอุดมศึกษา ภาคเหนือ",
			Description: "ตำแหน่งผู้บริหารสถานศึกษา",
		},
		{
			Key:         "site_copyright",
			Value:       "© 2026 โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ. All rights reserved.",
			Description: "ข้อความท้ายกระดาษและลิขสิทธิ์",
		},
		{
			Key:         "theme_primary_color",
			Value:       "#5f06c4",
			Description: "สีหลักของระบบเมื่อปิดโหมดสีประจำวัน (Default Brand Purple)",
		},
		{
			Key:         "theme_auto_color_enabled",
			Value:       "false",
			Description: "เปิด/ปิดระบบธีมสีประจำวันอัตโนมัติ (true/false)",
		},
		{
			Key:         "theme_day_color_sun",
			Value:       "#dc2626",
			Description: "สีประจำวันอาทิตย์ (Sunday - Red)",
		},
		{
			Key:         "theme_day_color_mon",
			Value:       "#eab308",
			Description: "สีประจำวันจันทร์ (Monday - Yellow)",
		},
		{
			Key:         "theme_day_color_tue",
			Value:       "#ec4899",
			Description: "สีประจำวันอังคาร (Tuesday - Pink)",
		},
		{
			Key:         "theme_day_color_wed",
			Value:       "#059669",
			Description: "สีประจำวันพุธ (Wednesday - Green)",
		},
		{
			Key:         "theme_day_color_thu",
			Value:       "#ea580c",
			Description: "สีประจำวันพฤหัสบดี (Thursday - Orange)",
		},
		{
			Key:         "theme_day_color_fri",
			Value:       "#0284c7",
			Description: "สีประจำวันศุกร์ (Friday - Sky Blue)",
		},
		{
			Key:         "theme_day_color_sat",
			Value:       "#7c3aed",
			Description: "สีประจำวันเสาร์ (Saturday - Purple)",
		},
		{
			Key:         "site_logo",
			Value:       "",
			Description: "URL หรือที่อยู่ไฟล์รูปภาพโลโก้ระบบ",
		},
		{
			Key:         "site_favicon",
			Value:       "",
			Description: "URL หรือที่อยู่ไฟล์ Favicon ของระบบ",
		},
	}

	for _, d := range defaults {
		var count int64
		db.Model(&models.SystemSetting{}).Where("key = ?", d.Key).Count(&count)
		if count == 0 {
			db.Create(&d)
		}
	}
	log.Println("Default system settings seeded.")
}

func seedInitialRooms(db *gorm.DB) {
	log.Println("Seeding standard 48 classrooms (4.1-4.16, 5.1-5.16, 6.1-6.16)...")
	for grade := 4; grade <= 6; grade++ {
		for roomNum := 1; roomNum <= 16; roomNum++ {
			roomId := fmt.Sprintf("%d.%d", grade, roomNum)
			room := models.Room{
				ID:         roomId,
				GradeLevel: grade,
				RoomNumber: roomNum,
			}
			db.FirstOrCreate(&room, models.Room{ID: roomId})
		}
	}
	log.Println("Classroom seeding completed.")
}

func seedInitialAdmin(db *gorm.DB) {
	// 1. If any SUPER_ADMIN already exists, do nothing (never reset passwords or log secrets)
	var superAdminCount int64
	if err := db.Model(&models.User{}).Where("role = ?", "SUPER_ADMIN").Count(&superAdminCount).Error; err != nil {
		log.Printf("Warning: Failed to count SUPER_ADMIN users: %v", err)
		return
	}
	if superAdminCount > 0 {
		return
	}

	adminEmail := strings.TrimSpace(os.Getenv("INITIAL_ADMIN_EMAIL"))
	if adminEmail == "" {
		adminEmail = "admin@tn.ac.th"
	}

	// 2. Zero-lockout upgrade: promote existing bootstrap admin@tn.ac.th to SUPER_ADMIN without touching password
	var existingAdmin models.User
	if err := db.Where("email ILIKE ?", adminEmail).First(&existingAdmin).Error; err == nil {
		if err := db.Model(&existingAdmin).Update("role", "SUPER_ADMIN").Error; err != nil {
			log.Printf("Warning: Failed to promote %s to SUPER_ADMIN: %v", adminEmail, err)
			return
		}
		log.Printf("Promoted existing user %s to SUPER_ADMIN (password preserved)", adminEmail)
		return
	}

	// 3. Fresh database: create initial SUPER_ADMIN only when password is available
	initialPassword := os.Getenv("INITIAL_ADMIN_PASSWORD")
	if initialPassword == "" {
		if strings.EqualFold(os.Getenv("ENVIRONMENT"), "production") {
			log.Println("Notice: No SUPER_ADMIN user found and INITIAL_ADMIN_PASSWORD is not set; skipping automatic admin creation")
			return
		}
		initialPassword = "Admin@2026"
	}

	passwordHash, err := utils.HashPassword(initialPassword)
	if err != nil {
		log.Printf("Warning: Failed to hash initial SUPER_ADMIN password: %v", err)
		return
	}

	now := time.Now()
	err = db.Transaction(func(tx *gorm.DB) error {
		adminID := uuid.New().String()
		adminUser := models.User{
			ID:            adminID,
			Name:          "ผู้ดูแลระบบสูงสุด NewTEA (Super Admin)",
			Email:         adminEmail,
			EmailVerified: true,
			Role:          "SUPER_ADMIN",
			Department:    "ฝ่ายวิชาการ",
			CreatedAt:     now,
			UpdatedAt:     now,
		}
		if err := tx.Create(&adminUser).Error; err != nil {
			return err
		}

		adminAccount := models.Account{
			ID:         uuid.New().String(),
			UserID:     adminUser.ID,
			AccountID:  adminUser.ID,
			ProviderID: "credential",
			Password:   passwordHash,
			CreatedAt:  now,
			UpdatedAt:  now,
		}
		return tx.Create(&adminAccount).Error
	})
	if err != nil {
		log.Printf("Warning: Failed to seed initial SUPER_ADMIN (%s): %v", adminEmail, err)
		return
	}
	log.Printf("Initial SUPER_ADMIN account created: %s", adminEmail)
}

