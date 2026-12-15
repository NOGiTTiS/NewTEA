package handlers

import (
	"crypto/subtle"
	"fmt"
	"os"
	"strings"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/models"
	"newtea-backend/internal/services"
	"newtea-backend/internal/utils"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ValidRoles lists supported roles in NewTEA
var ValidRoles = []string{"SUPER_ADMIN", "ADMIN", "ACADEMIC", "DEPT_HEAD", "TEACHER", "ADVISOR"}

// canManageTargetUser enforces role hierarchy so ADMIN cannot create, promote to, or modify SUPER_ADMIN accounts
func canManageTargetUser(actor *models.User, targetRole string, requestedRole string) *fiber.Error {
	if middleware.IsSuperAdmin(actor) {
		return nil
	}
	if strings.EqualFold(strings.TrimSpace(targetRole), "SUPER_ADMIN") {
		return fiber.NewError(fiber.StatusForbidden, "เฉพาะผู้ดูแลระบบสูงสุด (SUPER_ADMIN) เท่านั้นที่สามารถจัดการบัญชี SUPER_ADMIN ได้")
	}
	if strings.EqualFold(strings.TrimSpace(requestedRole), "SUPER_ADMIN") {
		return fiber.NewError(fiber.StatusForbidden, "เฉพาะผู้ดูแลระบบสูงสุด (SUPER_ADMIN) เท่านั้นที่สามารถกำหนดสิทธิ์ SUPER_ADMIN ได้")
	}
	return nil
}

// GetMe returns current authenticated user and their advisor assignments + profile stats
func GetMe(c *fiber.Ctx) error {
	user := middleware.GetCurrentUser(c)
	if user == nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
			"error": "Unauthorized",
		})
	}

	// Check if this user is an advisor of any room
	var advisorRecords []models.RoomAdvisor
	database.DB.Where("user_id = ?", user.ID).Order("room_id asc").Find(&advisorRecords)
	var advisorRooms []string
	for _, a := range advisorRecords {
		advisorRooms = append(advisorRooms, a.RoomID)
	}

	// Load linked auth providers & password status
	var accounts []models.Account
	database.DB.Where("user_id = ?", user.ID).Find(&accounts)
	providerSet := make(map[string]bool)
	providers := make([]string, 0, len(accounts))
	hasPassword := user.PasswordHash != ""
	for _, acc := range accounts {
		if acc.ProviderID != "" && !providerSet[acc.ProviderID] {
			providerSet[acc.ProviderID] = true
			providers = append(providers, acc.ProviderID)
		}
		if acc.ProviderID == "credential" && acc.Password != "" {
			hasPassword = true
		}
	}

	var teachingCourseCount int64
	database.DB.Model(&models.CourseTeacher{}).Where("user_id = ?", user.ID).Count(&teachingCourseCount)

	var activeSessionCount int64
	database.DB.Model(&models.Session{}).Where("user_id = ? AND expires_at > ?", user.ID, time.Now()).Count(&activeSessionCount)

	resp := fiber.Map{
		"user":                user,
		"isAdvisor":           len(advisorRooms) > 0 || user.Role == "ADVISOR",
		"advisorRooms":        advisorRooms,
		"providers":           providers,
		"hasPassword":         hasPassword,
		"teachingCourseCount": teachingCourseCount,
		"activeSessionCount":  activeSessionCount,
	}
	if middleware.IsAdminOrAbove(user) {
		var superAdminCount int64
		database.DB.Model(&models.User{}).Where("role = ?", "SUPER_ADMIN").Count(&superAdminCount)
		var adminCount int64
		database.DB.Model(&models.User{}).Where("role IN ?", []string{"SUPER_ADMIN", "ADMIN"}).Count(&adminCount)
		resp["superAdminCount"] = superAdminCount
		resp["adminCount"] = adminCount
	}

	return c.JSON(resp)
}

func validateProfileUpdate(name, department string) (string, string, string) {
	cleanName := strings.TrimSpace(name)
	cleanDept := strings.TrimSpace(department)
	if cleanName == "" {
		return "", "", "กรุณาระบุชื่อ-สกุล"
	}
	if len(cleanName) > 255 {
		return "", "", "ชื่อ-สกุลยาวเกินไป (สูงสุด 255 ตัวอักษร)"
	}
	if len(cleanDept) > 100 {
		return "", "", "ชื่อกลุ่มสาระการเรียนรู้ยาวเกินไป (สูงสุด 100 ตัวอักษร)"
	}
	return cleanName, cleanDept, ""
}

func validateNewPasswordLength(newPassword string) string {
	if len(newPassword) < 8 {
		return "รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร"
	}
	if len(newPassword) > 128 {
		return "รหัสผ่านใหม่ยาวเกินไป (สูงสุด 128 ตัวอักษร)"
	}
	return ""
}

// UpdateMe updates the authenticated user's own profile (name and department only; role/email immutable)
func UpdateMe(c *fiber.Ctx) error {
	currentUser := middleware.GetCurrentUser(c)
	if currentUser == nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var input struct {
		Name       string `json:"name"`
		Department string `json:"department"`
	}
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "ข้อมูลคำขอไม่ถูกต้อง"})
	}

	cleanName, cleanDept, errMsg := validateProfileUpdate(input.Name, input.Department)
	if errMsg != "" {
		return c.Status(400).JSON(fiber.Map{"error": errMsg})
	}

	updates := map[string]interface{}{
		"name":       cleanName,
		"updated_at": time.Now(),
	}
	// Security: department is an RBAC boundary for DEPT_HEAD. Never allow DEPT_HEAD or already-assigned users to change it via self-service.
	if strings.TrimSpace(currentUser.Department) == "" && !strings.EqualFold(currentUser.Role, "DEPT_HEAD") && cleanDept != "" {
		updates["department"] = cleanDept
	}

	if err := database.DB.Model(&models.User{}).Where("id = ?", currentUser.ID).Updates(updates).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถบันทึกข้อมูลโปรไฟล์ได้", err)
	}

	var updated models.User
	if err := database.DB.Where("id = ?", currentUser.ID).First(&updated).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดข้อมูลผู้ใช้ที่อัปเดตได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "บันทึกข้อมูลโปรไฟล์สำเร็จ",
		"user":    updated,
	})
}

// ChangeMyPassword allows the authenticated user to change or set their own password
func ChangeMyPassword(c *fiber.Ctx) error {
	currentUser := middleware.GetCurrentUser(c)
	if currentUser == nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Unauthorized"})
	}

	var input struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "ข้อมูลคำขอไม่ถูกต้อง"})
	}

	if errMsg := validateNewPasswordLength(input.NewPassword); errMsg != "" {
		return c.Status(400).JSON(fiber.Map{"error": errMsg})
	}

	var credAccount models.Account
	credErr := database.DB.Where("user_id = ? AND provider_id = ?", currentUser.ID, "credential").First(&credAccount).Error

	existingHash := ""
	if credErr == nil && credAccount.Password != "" {
		existingHash = credAccount.Password
	} else if currentUser.PasswordHash != "" {
		existingHash = currentUser.PasswordHash
	}

	if existingHash != "" {
		if input.CurrentPassword == "" || !utils.VerifyPassword(input.CurrentPassword, existingHash) {
			return c.Status(400).JSON(fiber.Map{"error": "รหัสผ่านปัจจุบันไม่ถูกต้อง"})
		}
	}

	hashed, err := utils.HashPassword(input.NewPassword)
	if err != nil {
		return internalError(c, 500, "ไม่สามารถเข้ารหัสรหัสผ่านใหม่ได้", err)
	}

	now := time.Now()
	currentSessionID := ""
	if sess, ok := c.Locals("session").(models.Session); ok {
		currentSessionID = sess.ID
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&models.User{}).Where("id = ?", currentUser.ID).Updates(map[string]interface{}{
			"password_hash": hashed,
			"updated_at":    now,
		}).Error; err != nil {
			return err
		}

		if credErr == nil {
			if err := tx.Model(&models.Account{}).Where("id = ?", credAccount.ID).Updates(map[string]interface{}{
				"password":   hashed,
				"updated_at": now,
			}).Error; err != nil {
				return err
			}
		} else if credErr == gorm.ErrRecordNotFound {
			newAcc := models.Account{
				ID:         uuid.NewString(),
				UserID:     currentUser.ID,
				AccountID:  currentUser.ID,
				ProviderID: "credential",
				Password:   hashed,
				CreatedAt:  now,
				UpdatedAt:  now,
			}
			if err := tx.Create(&newAcc).Error; err != nil {
				return err
			}
		} else {
			return credErr
		}

		// Revoke all other sessions while preserving current session
		if currentSessionID != "" {
			if err := tx.Where("user_id = ? AND id <> ?", currentUser.ID, currentSessionID).Delete(&models.Session{}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return internalError(c, 500, "ไม่สามารถเปลี่ยนรหัสผ่านได้", err)
	}

	return c.JSON(fiber.Map{
		"message":     "เปลี่ยนรหัสผ่านเรียบร้อยแล้ว",
		"hasPassword": true,
	})
}

// GetUsers lists all users with filtering and role stats (ADMIN only)
func GetUsers(c *fiber.Ctx) error {
	search := strings.TrimSpace(c.Query("search"))
	role := strings.TrimSpace(c.Query("role"))
	dept := strings.TrimSpace(c.Query("department"))

	query := database.DB.Model(&models.User{})

	if search != "" {
		pattern := "%" + escapeLikeWildcards(search) + "%"
		query = query.Where("name ILIKE ? OR email ILIKE ?", pattern, pattern)
	}

	if role != "" {
		query = query.Where("role = ?", strings.ToUpper(role))
	}

	if dept != "" {
		query = query.Where("department = ?", dept)
	}

	var users []models.User
	if err := query.Order("role asc, name asc").Find(&users).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายชื่อผู้ใช้งานได้", err)
	}

	// Map advisor rooms for each user
	var advisorRecords []models.RoomAdvisor
	database.DB.Order("room_id asc, advisor_order asc").Find(&advisorRecords)
	advisorRoomsByUser := make(map[string][]string)
	for _, a := range advisorRecords {
		advisorRoomsByUser[a.UserID] = append(advisorRoomsByUser[a.UserID], a.RoomID)
	}

	type UserDTO struct {
		models.User
		AdvisorRooms  []string `json:"advisorRooms"`
		IsPlaceholder bool     `json:"isPlaceholder,omitempty"`
	}

	userDTOs := make([]UserDTO, len(users))
	for i, u := range users {
		rooms := advisorRoomsByUser[u.ID]
		if rooms == nil {
			rooms = []string{}
		}
		userDTOs[i] = UserDTO{
			User:          u,
			AdvisorRooms:  rooms,
			IsPlaceholder: services.IsPlaceholderEmail(u.Email),
		}
	}

	// Role counts summary
	var roleCounts []struct {
		Role  string `json:"role"`
		Count int64  `json:"count"`
	}
	database.DB.Model(&models.User{}).Select("role, count(*) as count").Group("role").Scan(&roleCounts)

	stats := make(map[string]int64)
	for _, rc := range roleCounts {
		stats[rc.Role] = rc.Count
	}

	return c.JSON(fiber.Map{
		"users":           userDTOs,
		"total":           len(users),
		"roleStats":       stats,
		"superAdminCount": stats["SUPER_ADMIN"],
		"adminCount":      stats["SUPER_ADMIN"] + stats["ADMIN"],
	})
}

// CreateUserInput payload for creating a new user
type CreateUserInput struct {
	Name       string `json:"name"`
	Email      string `json:"email"`
	Role       string `json:"role"`
	Department string `json:"department"`
	Password   string `json:"password"`
}

// CreateUser creates a new teacher or administrative user (ADMIN only)
func CreateUser(c *fiber.Ctx) error {
	var input CreateUserInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	input.Name = strings.TrimSpace(input.Name)
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	input.Department = strings.TrimSpace(input.Department)
	input.Role = strings.ToUpper(strings.TrimSpace(input.Role))

	if input.Name == "" {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุชื่อ-นามสกุล"})
	}
	if input.Email == "" || !strings.Contains(input.Email, "@") {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุอีเมลที่ถูกต้อง"})
	}

	if input.Role == "" {
		input.Role = "TEACHER"
	}
	isValidRole := false
	for _, r := range ValidRoles {
		if r == input.Role {
			isValidRole = true
			break
		}
	}
	if !isValidRole {
		return c.Status(400).JSON(fiber.Map{"error": "บทบาทผู้ใช้ไม่ถูกต้อง"})
	}
	if fe := canManageTargetUser(middleware.GetCurrentUser(c), "", input.Role); fe != nil {
		return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
	}

	generatedPassword := ""
	if input.Password == "" {
		var genErr error
		generatedPassword, genErr = utils.GenerateRandomPassword(12)
		if genErr != nil {
			return internalError(c, 500, "ไม่สามารถสร้างรหัสผ่านชั่วคราวได้", genErr)
		}
		input.Password = generatedPassword
	} else if errMsg := validateNewPasswordLength(input.Password); errMsg != "" {
		return c.Status(400).JSON(fiber.Map{"error": errMsg})
	}

	// Check email uniqueness
	var count int64
	database.DB.Model(&models.User{}).Where("email ILIKE ?", input.Email).Count(&count)
	if count > 0 {
		return c.Status(400).JSON(fiber.Map{"error": "อีเมลนี้มีอยู่ในระบบแล้ว กรุณาใช้อีเมลอื่น"})
	}

	hash, err := utils.HashPassword(input.Password)
	if err != nil {
		return internalError(c, 500, "ไม่สามารถเข้ารหัสรหัสผ่านได้", err)
	}

	now := time.Now()
	newUserID := uuid.New().String()
	newUser := models.User{
		ID:            newUserID,
		Name:          input.Name,
		Email:         input.Email,
		Role:          input.Role,
		Department:    input.Department,
		EmailVerified: true,
		CreatedAt:     now,
		UpdatedAt:     now,
	}

	account := models.Account{
		ID:         uuid.New().String(),
		UserID:     newUserID,
		AccountID:  newUserID,
		ProviderID: "credential",
		Password:   hash,
		CreatedAt:  now,
		UpdatedAt:  now,
	}

	if err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&newUser).Error; err != nil {
			return err
		}
		return tx.Create(&account).Error
	}); err != nil {
		return internalError(c, 500, "ไม่สามารถสร้างบัญชีผู้ใช้งานได้", err)
	}

	resp := fiber.Map{
		"message": "สร้างผู้ใช้งานสำเร็จเรียบร้อยแล้ว",
		"user":    newUser,
	}
	if generatedPassword != "" {
		resp["temporaryPassword"] = generatedPassword
	}
	return c.Status(201).JSON(resp)
}

// UpdateUserInput payload for updating user details
type UpdateUserInput struct {
	Name       string `json:"name"`
	Email      string `json:"email"`
	Role       string `json:"role"`
	Department string `json:"department"`
}

// UpdateUser modifies user information (ADMIN only)
func UpdateUser(c *fiber.Ctx) error {
	id := c.Params("id")
	var input UpdateUserInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	input.Name = strings.TrimSpace(input.Name)
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	input.Department = strings.TrimSpace(input.Department)
	input.Role = strings.ToUpper(strings.TrimSpace(input.Role))

	if input.Name == "" {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุชื่อ-นามสกุล"})
	}
	if input.Email == "" || !strings.Contains(input.Email, "@") {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุอีเมลที่ถูกต้อง"})
	}

	isValidRole := false
	for _, r := range ValidRoles {
		if r == input.Role {
			isValidRole = true
			break
		}
	}
	if !isValidRole {
		return c.Status(400).JSON(fiber.Map{"error": "บทบาทผู้ใช้ไม่ถูกต้อง"})
	}
	if fe := canManageTargetUser(middleware.GetCurrentUser(c), "", input.Role); fe != nil {
		return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
	}

	var user models.User
	currentUser := middleware.GetCurrentUser(c)

	err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).First(&user).Error; err != nil {
			return fiber.NewError(404, "ไม่พบบัญชีผู้ใช้ในระบบ")
		}

		if fe := canManageTargetUser(currentUser, user.Role, input.Role); fe != nil {
			return fe
		}

		// Self-demotion safeguard for SUPER_ADMIN and ADMIN
		if currentUser != nil && currentUser.ID == user.ID && user.Role == "SUPER_ADMIN" && input.Role != "SUPER_ADMIN" {
			return fiber.NewError(400, "ไม่สามารถลดสิทธิ์บทบาทผู้ดูแลระบบสูงสุดของตนเองได้")
		}
		if currentUser != nil && currentUser.ID == user.ID && strings.EqualFold(user.Role, "ADMIN") && !strings.EqualFold(input.Role, "ADMIN") {
			return fiber.NewError(400, "ไม่สามารถลดสิทธิ์บทบาทผู้ดูแลระบบของตนเองได้")
		}

		// Safety check: Prevent demoting the last SUPER_ADMIN
		if user.Role == "SUPER_ADMIN" && input.Role != "SUPER_ADMIN" {
			var superAdminCount int64
			tx.Model(&models.User{}).Where("role = ? AND id != ?", "SUPER_ADMIN", user.ID).Count(&superAdminCount)
			if superAdminCount == 0 {
				return fiber.NewError(400, "ต้องมีผู้ดูแลระบบสูงสุด (SUPER_ADMIN) อย่างน้อย 1 บัญชี")
			}
		}

		// Check email uniqueness if email changed
		if user.Email != input.Email {
			var count int64
			tx.Model(&models.User{}).Where("email ILIKE ? AND id != ?", input.Email, id).Count(&count)
			if count > 0 {
				return fiber.NewError(400, "อีเมลนี้มีผู้ใช้งานอื่นใช้อยู่แล้ว")
			}
		}

		user.Name = input.Name
		user.Email = input.Email
		user.Role = input.Role
		user.Department = input.Department
		user.UpdatedAt = time.Now()

		return tx.Save(&user).Error
	})
	if err != nil {
		if fe, ok := err.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถอัปเดตข้อมูลผู้ใช้ได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "อัปเดตข้อมูลผู้ใช้เรียบร้อยแล้ว",
		"user":    user,
	})
}

// DeleteUser removes a user and their associated credentials (ADMIN only)
func DeleteUser(c *fiber.Ctx) error {
	id := c.Params("id")

	// Safeguard 1: Cannot delete self
	currentUser := middleware.GetCurrentUser(c)
	if currentUser != nil && currentUser.ID == id {
		return c.Status(400).JSON(fiber.Map{"error": "ไม่สามารถลบบัญชีของตนเองที่กำลังเข้าสู่ระบบอยู่ได้"})
	}

	// Clean up associated records atomically in transaction
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		var user models.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).First(&user).Error; err != nil {
			return fiber.NewError(404, "ไม่พบบัญชีผู้ใช้ในระบบ")
		}

		if fe := canManageTargetUser(currentUser, user.Role, ""); fe != nil {
			return fe
		}

		// Safeguard 2: Cannot delete last SUPER_ADMIN
		if user.Role == "SUPER_ADMIN" {
			var superAdminCount int64
			tx.Model(&models.User{}).Where("role = ? AND id != ?", "SUPER_ADMIN", id).Count(&superAdminCount)
			if superAdminCount == 0 {
				return fiber.NewError(400, "ไม่สามารถลบผู้ดูแลระบบสูงสุด (SUPER_ADMIN) คนสุดท้ายได้")
			}
		}

		// Safeguard 3: Cannot delete a user who owns courses without reassigning first
		var ownedCourses int64
		if err := tx.Model(&models.Course{}).Where("created_by_id = ?", id).Count(&ownedCourses).Error; err != nil {
			return err
		}
		if ownedCourses > 0 {
			return fiber.NewError(400, fmt.Sprintf("ไม่สามารถลบบัญชีนี้ได้ เนื่องจากเป็นผู้สร้างรายวิชาอยู่ %d วิชา", ownedCourses))
		}

		if err := tx.Where("user_id = ?", id).Delete(&models.Session{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", id).Delete(&models.Account{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", id).Delete(&models.RoomAdvisor{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", id).Delete(&models.CourseTeacher{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ?", id).Delete(&models.User{}).Error
	})
	if err != nil {
		if fe, ok := err.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถลบบัญชีผู้ใช้ได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "ลบบัญชีผู้ใช้เรียบร้อยแล้ว",
	})
}

// ResetPasswordInput payload
type ResetPasswordInput struct {
	Password string `json:"password"`
}

// ResetUserPassword updates or sets a new password for a user (ADMIN only)
func ResetUserPassword(c *fiber.Ctx) error {
	id := c.Params("id")
	var input ResetPasswordInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	if errMsg := validateNewPasswordLength(input.Password); errMsg != "" {
		return c.Status(400).JSON(fiber.Map{"error": errMsg})
	}

	var user models.User
	if err := database.DB.Where("id = ?", id).First(&user).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "ไม่พบบัญชีผู้ใช้ในระบบ"})
	}
	if fe := canManageTargetUser(middleware.GetCurrentUser(c), user.Role, ""); fe != nil {
		return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
	}

	hash, err := utils.HashPassword(input.Password)
	if err != nil {
		return internalError(c, 500, "ไม่สามารถเข้ารหัสรหัสผ่านได้", err)
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var account models.Account
		findErr := tx.Where("user_id = ? AND provider_id = ?", id, "credential").First(&account).Error
		now := time.Now()
		if findErr != nil {
			account = models.Account{
				ID:         uuid.New().String(),
				UserID:     id,
				AccountID:  id,
				ProviderID: "credential",
				Password:   hash,
				CreatedAt:  now,
				UpdatedAt:  now,
			}
			if err := tx.Create(&account).Error; err != nil {
				return err
			}
		} else {
			account.Password = hash
			account.UpdatedAt = now
			if err := tx.Save(&account).Error; err != nil {
				return err
			}
		}
		// Sync user.password_hash as well
		if err := tx.Model(&models.User{}).Where("id = ?", id).Updates(map[string]interface{}{
			"password_hash": hash,
			"updated_at":    now,
		}).Error; err != nil {
			return err
		}
		// Revoke all existing sessions so old sessions cannot remain logged in after password reset
		return tx.Where("user_id = ?", id).Delete(&models.Session{}).Error
	})
	if err != nil {
		return internalError(c, 500, "ไม่สามารถรีเซ็ตรหัสผ่านได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "รีเซ็ตรหัสผ่านสำหรับ " + user.Name + " เรียบร้อยแล้ว",
	})
}

// UpdateUserRoleInput payload
type UpdateUserRoleInput struct {
	Role string `json:"role"`
}

// UpdateUserRole changes a user's role (ADMIN only)
func UpdateUserRole(c *fiber.Ctx) error {
	id := c.Params("id")
	var input UpdateUserRoleInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	input.Role = strings.ToUpper(strings.TrimSpace(input.Role))
	isValid := false
	for _, r := range ValidRoles {
		if r == input.Role {
			isValid = true
			break
		}
	}
	if !isValid {
		return c.Status(400).JSON(fiber.Map{
			"error":      "Invalid role. Supported roles: SUPER_ADMIN, ADMIN, ACADEMIC, DEPT_HEAD, TEACHER, ADVISOR",
			"validRoles": ValidRoles,
		})
	}

	currentUser := middleware.GetCurrentUser(c)
	if fe := canManageTargetUser(currentUser, "", input.Role); fe != nil {
		return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
	}

	var user models.User
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).First(&user).Error; err != nil {
			return fiber.NewError(404, "User not found")
		}

		if fe := canManageTargetUser(currentUser, user.Role, input.Role); fe != nil {
			return fe
		}

		if currentUser != nil && currentUser.ID == user.ID && user.Role == "SUPER_ADMIN" && input.Role != "SUPER_ADMIN" {
			return fiber.NewError(400, "ไม่สามารถลดสิทธิ์บทบาทผู้ดูแลระบบสูงสุดของตนเองได้")
		}
		if currentUser != nil && currentUser.ID == user.ID && strings.EqualFold(user.Role, "ADMIN") && !strings.EqualFold(input.Role, "ADMIN") {
			return fiber.NewError(400, "ไม่สามารถลดสิทธิ์บทบาทผู้ดูแลระบบของตนเองได้")
		}

		if user.Role == "SUPER_ADMIN" && input.Role != "SUPER_ADMIN" {
			var superAdminCount int64
			tx.Model(&models.User{}).Where("role = ? AND id != ?", "SUPER_ADMIN", user.ID).Count(&superAdminCount)
			if superAdminCount == 0 {
				return fiber.NewError(400, "ต้องมีผู้ดูแลระบบสูงสุด (SUPER_ADMIN) อย่างน้อย 1 บัญชี")
			}
		}

		user.Role = input.Role
		user.UpdatedAt = time.Now()
		return tx.Save(&user).Error
	})
	if err != nil {
		if fe, ok := err.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถอัปเดตสิทธิ์ผู้ใช้ได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "อัปเดตสิทธิ์ผู้ใช้เรียบร้อยแล้ว",
		"user":    user,
	})
}

// UpdateUserDeptInput payload
type UpdateUserDeptInput struct {
	Department string `json:"department"`
}

// UpdateUserDepartment updates user's learning group department (ADMIN only)
func UpdateUserDepartment(c *fiber.Ctx) error {
	id := c.Params("id")
	var input UpdateUserDeptInput
	if err := c.BodyParser(&input); err != nil {
		return c.Status(400).JSON(fiber.Map{"error": "Invalid request body"})
	}

	var user models.User
	if err := database.DB.Where("id = ?", id).First(&user).Error; err != nil {
		return c.Status(404).JSON(fiber.Map{"error": "User not found"})
	}
	if fe := canManageTargetUser(middleware.GetCurrentUser(c), user.Role, ""); fe != nil {
		return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
	}

	user.Department = strings.TrimSpace(input.Department)
	user.UpdatedAt = time.Now()
	if err := database.DB.Save(&user).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถอัปเดตกลุ่มสาระการเรียนรู้ได้", err)
	}

	return c.JSON(fiber.Map{
		"message": "อัปเดตกลุ่มสาระการเรียนรู้เรียบร้อยแล้ว",
		"user":    user,
	})
}

// SetupFirstAdminInput payload
type SetupFirstAdminInput struct {
	UserID         string `json:"userId"`
	Email          string `json:"email"`
	BootstrapToken string `json:"bootstrapToken"`
}

// SetupFirstAdmin boots the first super administrator if no SUPER_ADMIN exists in the system
func SetupFirstAdmin(c *fiber.Ctx) error {
	var input SetupFirstAdminInput
	_ = c.BodyParser(&input)

	input.Email = strings.TrimSpace(input.Email)
	input.UserID = strings.TrimSpace(input.UserID)
	currentUser := middleware.GetCurrentUser(c)

	if input.Email == "" && input.UserID == "" && currentUser != nil {
		input.Email = currentUser.Email
		input.UserID = currentUser.ID
	}

	if input.Email == "" && input.UserID == "" {
		return c.Status(400).JSON(fiber.Map{"error": "กรุณาระบุอีเมลหรือรหัสผู้ใช้ที่ต้องการแต่งตั้งเป็นผู้ดูแลระบบสูงสุด"})
	}

	var targetUser models.User
	txErr := database.DB.Transaction(func(tx *gorm.DB) error {
		// Prevent TOCTOU race when booting initial SUPER_ADMIN
		if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtext('newtea_setup_first_admin'))").Error; err != nil {
			return err
		}

		var superAdminCount int64
		if err := tx.Model(&models.User{}).Where("role = ?", "SUPER_ADMIN").Count(&superAdminCount).Error; err != nil {
			return err
		}

		if superAdminCount > 0 {
			if !middleware.IsSuperAdmin(currentUser) {
				return fiber.NewError(fiber.StatusForbidden, "มีผู้ดูแลระบบสูงสุดในระบบแล้ว การตั้งค่าผู้ดูแลเพิ่มเติมต้องทำโดย SUPER_ADMIN เท่านั้น")
			}
		} else if strings.EqualFold(os.Getenv("ENVIRONMENT"), "production") && !middleware.IsSuperAdmin(currentUser) {
			expectedToken := strings.TrimSpace(os.Getenv("BOOTSTRAP_SETUP_TOKEN"))
			providedToken := strings.TrimSpace(c.Get("X-Bootstrap-Token"))
			if providedToken == "" {
				providedToken = strings.TrimSpace(input.BootstrapToken)
			}
			if expectedToken == "" {
				return fiber.NewError(fiber.StatusForbidden, "Production mode requires INITIAL_ADMIN_PASSWORD or BOOTSTRAP_SETUP_TOKEN to initialize SUPER_ADMIN")
			}
			if len(providedToken) == 0 || subtle.ConstantTimeCompare([]byte(providedToken), []byte(expectedToken)) != 1 {
				return fiber.NewError(fiber.StatusForbidden, "Invalid or missing bootstrap setup token")
			}
		}

		var findErr error
		if input.UserID != "" {
			findErr = tx.Where("id = ?", input.UserID).First(&targetUser).Error
		} else {
			findErr = tx.Where("email ILIKE ?", input.Email).First(&targetUser).Error
		}
		if findErr != nil {
			return fiber.NewError(404, "ไม่พบบัญชีผู้ใช้ที่ระบุในระบบ")
		}

		targetUser.Role = "SUPER_ADMIN"
		targetUser.UpdatedAt = time.Now()
		return tx.Save(&targetUser).Error
	})
	if txErr != nil {
		if fe, ok := txErr.(*fiber.Error); ok {
			return c.Status(fe.Code).JSON(fiber.Map{"error": fe.Message})
		}
		return internalError(c, 500, "ไม่สามารถแต่งตั้งผู้ดูแลระบบสูงสุดได้", txErr)
	}

	return c.JSON(fiber.Map{
		"message": "แต่งตั้งผู้ดูแลระบบสูงสุด (SUPER_ADMIN) สำเร็จเรียบร้อยแล้ว",
		"user":    targetUser,
	})
}

// ImportUsers handles multipart file upload of Excel/CSV users
func ImportUsers(c *fiber.Ctx) error {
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

	result, err := services.ParseAndImportUsers(file, fileHeader.Filename)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"error": "ไม่สามารถนำเข้าไฟล์ผู้ใช้ได้ กรุณาตรวจสอบรูปแบบไฟล์",
		})
	}

	return c.JSON(fiber.Map{
		"message": fmt.Sprintf("นำเข้าข้อมูลผู้ใช้สำเร็จ: ดำเนินการ %d รายการ, เพิ่มใหม่ %d คน, อัปเดต %d คน",
			result.TotalProcessed, result.CreatedCount, result.UpdatedCount),
		"result": result,
	})
}

// GetUserTemplate returns CSV template for users with UTF-8 BOM
func GetUserTemplate(c *fiber.Ctx) error {
	// Prepend UTF-8 BOM so Microsoft Excel on Windows opens Thai text correctly
	csvContent := "\xef\xbb\xbfname,email,department,role,password\n" +
		"สมชาย ใจดี,somchai.j@tn.ac.th,กลุ่มสาระการเรียนรู้คณิตศาสตร์,TEACHER,\n" +
		"สมหญิง รักเรียน,somying.r@tn.ac.th,กลุ่มสาระการเรียนรู้วิทยาศาสตร์และเทคโนโลยี,DEPT_HEAD,\n" +
		"แอดมิน ระบบ,admin.sys@tn.ac.th,,ADMIN,\n"

	c.Set("Content-Type", "text/csv; charset=utf-8")
	c.Set("Content-Disposition", "attachment; filename=users_template.csv")
	return c.SendString(csvContent)
}

// GetUserTemplateXlsx generates native Excel (.xlsx) template for users
func GetUserTemplateXlsx(c *fiber.Ctx) error {
	f := excelize.NewFile()
	defer f.Close()

	sheet := "Users"
	f.SetSheetName("Sheet1", sheet)

	headers := []string{"name", "email", "department", "role", "password"}
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		f.SetCellValue(sheet, cell, h)
	}

	f.SetCellValue(sheet, "A2", "สมชาย ใจดี")
	f.SetCellValue(sheet, "B2", "somchai.j@tn.ac.th")
	f.SetCellValue(sheet, "C2", "กลุ่มสาระการเรียนรู้คณิตศาสตร์")
	f.SetCellValue(sheet, "D2", "TEACHER")
	f.SetCellValue(sheet, "E2", "")

	f.SetCellValue(sheet, "A3", "สมหญิง รักเรียน")
	f.SetCellValue(sheet, "B3", "somying.r@tn.ac.th")
	f.SetCellValue(sheet, "C3", "กลุ่มสาระการเรียนรู้วิทยาศาสตร์และเทคโนโลยี")
	f.SetCellValue(sheet, "D3", "DEPT_HEAD")
	f.SetCellValue(sheet, "E3", "")

	f.SetCellValue(sheet, "A4", "แอดมิน ระบบ")
	f.SetCellValue(sheet, "B4", "admin.sys@tn.ac.th")
	f.SetCellValue(sheet, "C4", "")
	f.SetCellValue(sheet, "D4", "ADMIN")
	f.SetCellValue(sheet, "E4", "")

	c.Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	c.Set("Content-Disposition", "attachment; filename=users_template.xlsx")
	return f.Write(c.Response().BodyWriter())
}

