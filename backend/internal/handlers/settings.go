package handlers

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/models"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

var (
	criteriaCacheMu     sync.RWMutex
	criteriaCache       *AssessmentCriteriaConfig
	criteriaCacheExpiry time.Time
	hexColorRegex       = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
)

// AssessmentAspectCriteria defines threshold settings for an individual aspect
type AssessmentAspectCriteria struct {
	Name              string  `json:"name"`
	ItemCount         int     `json:"itemCount"`
	ExcellentMinGrade float64 `json:"excellentMinGrade"` // e.g. 2.0 (>= 2.0 -> Level 3)
	GoodMinGrade      float64 `json:"goodMinGrade"`      // e.g. 1.0 (>= 1.0 -> Level 2)
	PassMinGrade      float64 `json:"passMinGrade"`      // e.g. 0.0 (>= 0.0 -> Level 1)
	DefaultLevel      int     `json:"defaultLevel"`      // 3
}

// SpecialGradeCriteria defines mapping rules for special grades (มส, ร)
type SpecialGradeCriteria struct {
	MsLevel int `json:"msLevel"` // default 0
	RLevel  int `json:"rLevel"`  // default 0
}

// AssessmentCriteriaConfig holds the full system setting configuration
type AssessmentCriteriaConfig struct {
	Mode              string                   `json:"mode"` // GRADE_BASED
	Desirable         AssessmentAspectCriteria `json:"desirable"`
	Reading           AssessmentAspectCriteria `json:"reading"`
	Competency        AssessmentAspectCriteria `json:"competency"`
	SpecialGradeRules SpecialGradeCriteria     `json:"specialGradeRules"`
}

// GetDefaultAssessmentCriteria returns fallback configuration
func GetDefaultAssessmentCriteria() AssessmentCriteriaConfig {
	return AssessmentCriteriaConfig{
		Mode: "GRADE_BASED",
		Desirable: AssessmentAspectCriteria{
			Name:              "คุณลักษณะอันพึงประสงค์",
			ItemCount:         8,
			ExcellentMinGrade: 2.0,
			GoodMinGrade:      1.0,
			PassMinGrade:      0.0,
			DefaultLevel:      3,
		},
		Reading: AssessmentAspectCriteria{
			Name:              "การอ่าน คิดวิเคราะห์ และเขียน",
			ItemCount:         5,
			ExcellentMinGrade: 2.0,
			GoodMinGrade:      1.0,
			PassMinGrade:      0.0,
			DefaultLevel:      3,
		},
		Competency: AssessmentAspectCriteria{
			Name:              "สมรรถนะสำคัญของผู้เรียน",
			ItemCount:         5,
			ExcellentMinGrade: 2.0,
			GoodMinGrade:      1.0,
			PassMinGrade:      0.0,
			DefaultLevel:      3,
		},
		SpecialGradeRules: SpecialGradeCriteria{
			MsLevel: 1,
			RLevel:  1,
		},
	}
}

// LoadCurrentAssessmentCriteria loads config from DB (with short in-memory cache) or returns defaults
func LoadCurrentAssessmentCriteria() AssessmentCriteriaConfig {
	criteriaCacheMu.RLock()
	if criteriaCache != nil && time.Now().Before(criteriaCacheExpiry) {
		cfg := *criteriaCache
		criteriaCacheMu.RUnlock()
		return cfg
	}
	criteriaCacheMu.RUnlock()

	if database.DB == nil {
		return GetDefaultAssessmentCriteria()
	}

	var setting models.SystemSetting
	err := database.DB.Where("key = ?", "assessment_criteria").First(&setting).Error
	if err != nil {
		return GetDefaultAssessmentCriteria()
	}

	var config AssessmentCriteriaConfig
	if err := json.Unmarshal([]byte(setting.Value), &config); err != nil {
		return GetDefaultAssessmentCriteria()
	}

	criteriaCacheMu.Lock()
	criteriaCache = &config
	criteriaCacheExpiry = time.Now().Add(30 * time.Second)
	criteriaCacheMu.Unlock()
	return config
}

// GetAssessmentCriteria returns the current assessment criteria
func GetAssessmentCriteria(c *fiber.Ctx) error {
	config := LoadCurrentAssessmentCriteria()
	return c.JSON(fiber.Map{
		"criteria": config,
	})
}

// UpdateAssessmentCriteria updates the assessment criteria
func UpdateAssessmentCriteria(c *fiber.Ctx) error {
	var input AssessmentCriteriaConfig
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "ข้อมูลคำขอไม่ถูกต้อง"})
	}

	// Enforce valid item counts
	input.Desirable.ItemCount = 8
	input.Reading.ItemCount = 5
	input.Competency.ItemCount = 5
	if input.Desirable.DefaultLevel < 1 || input.Desirable.DefaultLevel > 3 {
		input.Desirable.DefaultLevel = 3
	}
	if input.Reading.DefaultLevel < 1 || input.Reading.DefaultLevel > 3 {
		input.Reading.DefaultLevel = 3
	}
	if input.Competency.DefaultLevel < 1 || input.Competency.DefaultLevel > 3 {
		input.Competency.DefaultLevel = 3
	}

	// Validate thresholds monotonicity and bounds (0..4) and special grade levels (0..3)
	for _, aspect := range []AssessmentAspectCriteria{input.Desirable, input.Reading, input.Competency} {
		if aspect.ExcellentMinGrade < 0 || aspect.ExcellentMinGrade > 4 ||
			aspect.GoodMinGrade < 0 || aspect.GoodMinGrade > 4 ||
			aspect.PassMinGrade < 0 || aspect.PassMinGrade > 4 {
			return c.Status(400).JSON(fiber.Map{"error": "เกณฑ์ระดับคะแนนต้องอยู่ระหว่าง 0.0 ถึง 4.0"})
		}
		if aspect.ExcellentMinGrade < aspect.GoodMinGrade || aspect.GoodMinGrade < aspect.PassMinGrade {
			return c.Status(400).JSON(fiber.Map{"error": "เกณฑ์ดีเยี่ยมต้องมากกว่าหรือเท่ากับดี และดีต้องมากกว่าหรือเท่ากับผ่าน"})
		}
	}
	if input.SpecialGradeRules.MsLevel < 0 || input.SpecialGradeRules.MsLevel > 3 ||
		input.SpecialGradeRules.RLevel < 0 || input.SpecialGradeRules.RLevel > 3 {
		return c.Status(400).JSON(fiber.Map{"error": "ระดับผลการประเมินพิเศษ (มส, ร) ต้องอยู่ระหว่าง 0 ถึง 3"})
	}

	if input.Mode == "" {
		input.Mode = "GRADE_BASED"
	}

	bytes, err := json.MarshalIndent(input, "", "  ")
	if err != nil {
		return internalError(c, 500, "ไม่สามารถประมวลผลข้อมูลเกณฑ์การประเมินได้", err)
	}

	var setting models.SystemSetting
	err = database.DB.Where("key = ?", "assessment_criteria").First(&setting).Error
	if err == gorm.ErrRecordNotFound {
		setting = models.SystemSetting{
			Key:         "assessment_criteria",
			Value:       string(bytes),
			Description: "เกณฑ์การคำนวณการประเมิน 3 ด้านอัตโนมัติจากผลการเรียน",
			UpdatedAt:   time.Now(),
		}
		if err := database.DB.Create(&setting).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถสร้างการตั้งค่าเกณฑ์การประเมินได้", err)
		}
	} else if err != nil {
		return internalError(c, 500, "ไม่สามารถเข้าถึงฐานข้อมูลได้", err)
	} else {
		setting.Value = string(bytes)
		setting.UpdatedAt = time.Now()
		if err := database.DB.Save(&setting).Error; err != nil {
			return internalError(c, 500, "ไม่สามารถบันทึกเกณฑ์การประเมินได้", err)
		}
	}

	criteriaCacheMu.Lock()
	criteriaCache = &input
	criteriaCacheExpiry = time.Now().Add(30 * time.Second)
	criteriaCacheMu.Unlock()

	return c.JSON(fiber.Map{
		"message":  "บันทึกเกณฑ์การประเมิน 3 ด้านสำเร็จ",
		"criteria": input,
	})
}

// GetPublicSettings returns system settings that are safe for public consumption (theming, branding)
func GetPublicSettings(c *fiber.Ctx) error {
	publicKeys := []string{
		"system_name",
		"system_detail",
		"school_name",
		"school_address",
		"director_name",
		"director_title",
		"site_copyright",
		"theme_primary_color",
		"theme_auto_color_enabled",
		"theme_day_color_sun",
		"theme_day_color_mon",
		"theme_day_color_tue",
		"theme_day_color_wed",
		"theme_day_color_thu",
		"theme_day_color_fri",
		"theme_day_color_sat",
		"site_logo",
		"site_favicon",
	}

	var settings []models.SystemSetting
	if err := database.DB.Where("key IN ?", publicKeys).Find(&settings).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดข้อมูลการตั้งค่าสาธารณะได้", err)
	}

	result := make(map[string]string)
	for _, s := range settings {
		result[s.Key] = s.Value
	}

	// Fallback defaults if not set in DB
	if _, ok := result["system_name"]; !ok {
		result["system_name"] = "NewTEA - Triam Evaluation & Assessment"
	}
	if _, ok := result["system_detail"]; !ok {
		result["system_detail"] = "ระบบบันทึกผลการเรียนประจำรายวิชา โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ"
	}
	if _, ok := result["school_name"]; !ok {
		result["school_name"] = "โรงเรียนเตรียมอุดมศึกษา ภาคเหนือ"
	}
	if _, ok := result["director_name"]; !ok {
		result["director_name"] = "นายยงค์ยุทธ รุ่งแจ้ง"
	}
	if _, ok := result["director_title"]; !ok {
		result["director_title"] = "ผู้อำนวยการโรงเรียนเตรียมอุดมศึกษา ภาคเหนือ"
	}
	if _, ok := result["theme_primary_color"]; !ok {
		result["theme_primary_color"] = "#5f06c4"
	}
	if _, ok := result["theme_auto_color_enabled"]; !ok {
		result["theme_auto_color_enabled"] = "false"
	}

	return c.JSON(fiber.Map{
		"data":     result,
		"settings": result,
	})
}

// GetAllSettings returns all system settings as a key-value map for administrators
func GetAllSettings(c *fiber.Ctx) error {
	var settings []models.SystemSetting
	if err := database.DB.Find(&settings).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดข้อมูลการตั้งค่าระบบได้", err)
	}

	result := make(map[string]string)
	for _, s := range settings {
		result[s.Key] = s.Value
	}

	return c.JSON(fiber.Map{
		"data":     result,
		"settings": result,
	})
}

// UpdateSystemSettings updates or inserts whitelisted system settings from a key-value map
func UpdateSystemSettings(c *fiber.Ctx) error {
	var input map[string]string
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "ข้อมูลคำขอไม่ถูกต้อง"})
	}

	allowedKeys := map[string]bool{
		"system_name":              true,
		"system_detail":            true,
		"school_name":              true,
		"school_address":           true,
		"director_name":            true,
		"director_title":           true,
		"site_copyright":           true,
		"theme_primary_color":      true,
		"theme_auto_color_enabled": true,
		"theme_day_color_sun":      true,
		"theme_day_color_mon":      true,
		"theme_day_color_tue":      true,
		"theme_day_color_wed":      true,
		"theme_day_color_thu":      true,
		"theme_day_color_fri":      true,
		"theme_day_color_sat":      true,
		"site_logo":                true,
		"site_favicon":             true,
	}

	sanitized := make(map[string]string, len(input))
	for k, v := range input {
		if !allowedKeys[k] {
			return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("ไม่อนุญาตให้แก้ไขการตั้งค่า '%s' ผ่านจุดเชื่อมต่อนี้", k)})
		}
		trimmed := strings.TrimSpace(v)
		if len(trimmed) > 2048 {
			return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("ค่าของการตั้งค่า '%s' ยาวเกินกำหนด", k)})
		}
		if strings.HasPrefix(k, "theme_") && k != "theme_auto_color_enabled" {
			if !hexColorRegex.MatchString(trimmed) {
				return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("รหัสสี '%s' ต้องอยู่ในรูปแบบ #RRGGBB", k)})
			}
		}
		if k == "theme_auto_color_enabled" && trimmed != "true" && trimmed != "false" {
			return c.Status(400).JSON(fiber.Map{"error": "theme_auto_color_enabled ต้องเป็น true หรือ false"})
		}
		if k == "site_logo" || k == "site_favicon" {
			if trimmed != "" && !strings.HasPrefix(trimmed, "/uploads/") && !strings.HasPrefix(trimmed, "https://") && !strings.HasPrefix(trimmed, "http://") && !strings.HasPrefix(trimmed, "/") {
				return c.Status(400).JSON(fiber.Map{"error": fmt.Sprintf("URL ของ '%s' ไม่ปลอดภัย", k)})
			}
		}
		sanitized[k] = trimmed
	}

	now := time.Now()
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		for k, v := range sanitized {
			var setting models.SystemSetting
			err := tx.Where("key = ?", k).First(&setting).Error
			if err == gorm.ErrRecordNotFound {
				setting = models.SystemSetting{
					Key:       k,
					Value:     v,
					UpdatedAt: now,
				}
				if err := tx.Create(&setting).Error; err != nil {
					return err
				}
			} else if err != nil {
				return err
			} else {
				setting.Value = v
				setting.UpdatedAt = now
				if err := tx.Save(&setting).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกการตั้งค่าระบบได้", err)
	}

	return c.JSON(fiber.Map{
		"message":  "บันทึกการตั้งค่าระบบเรียบร้อยแล้ว",
		"settings": sanitized,
	})
}

// UploadSettingImage handles uploading logo or favicon files for branding
func UploadSettingImage(c *fiber.Ctx) error {
	file, err := c.FormFile("file")
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาเลือกไฟล์รูปภาพที่ต้องการอัปโหลด"})
	}

	// Validate file size <= 5MB
	if file.Size > 5*1024*1024 {
		return c.Status(400).JSON(fiber.Map{"error": "ขนาดไฟล์เกินกำหนด (สูงสุด 5MB)"})
	}

	// Validate extension (SVG disallowed to prevent Stored XSS)
	ext := strings.ToLower(filepath.Ext(file.Filename))
	allowedExts := map[string]bool{
		".png":  true,
		".jpg":  true,
		".jpeg": true,
		".webp": true,
		".ico":  true,
		".gif":  true,
	}
	if !allowedExts[ext] {
		return c.Status(400).JSON(fiber.Map{"error": "รองรับเฉพาะไฟล์รูปภาพ (PNG, JPG, JPEG, WEBP, ICO, GIF)"})
	}

	if _, validMagic := detectUploadMagicBytes(file, allowedExts); !validMagic {
		return c.Status(400).JSON(fiber.Map{"error": "เนื้อหาไฟล์ไม่ตรงกับนามสกุลรูปภาพที่อนุญาต"})
	}

	// Whitelist imageType strictly to prevent path traversal
	imageType := strings.ToLower(strings.TrimSpace(c.FormValue("type")))
	switch imageType {
	case "logo", "favicon", "branding":
	case "":
		imageType = "branding"
	default:
		return c.Status(400).JSON(fiber.Map{"error": "ประเภทไฟล์รูปภาพไม่ถูกต้อง (รองรับเฉพาะ logo, favicon, branding)"})
	}

	uploadBase := strings.TrimSpace(os.Getenv("UPLOAD_DIR"))
	if uploadBase == "" {
		uploadBase = "uploads"
	}
	brandingDir := filepath.Join(uploadBase, "branding")
	if err := os.MkdirAll(brandingDir, 0755); err != nil {
		return c.Status(500).JSON(fiber.Map{"error": "ไม่สามารถสร้างโฟลเดอร์สำหรับจัดเก็บไฟล์ได้"})
	}

	cleanFileName := fmt.Sprintf("%s_%s%s", imageType, uuid.New().String(), ext)
	targetPath := filepath.Join(brandingDir, cleanFileName)

	if err := c.SaveFile(file, targetPath); err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกไฟล์รูปภาพได้", err)
	}

	relPath := "/uploads/branding/" + cleanFileName

	return c.JSON(fiber.Map{
		"success":  true,
		"filePath": relPath,
		"url":      relPath,
		"message":  "อัปโหลดรูปภาพสำเร็จ",
	})
}
