package services

import (
	"encoding/csv"
	"fmt"
	"io"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/models"
	"newtea-backend/internal/utils"

	"github.com/google/uuid"
	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type GeneratedUserCredential struct {
	Name              string `json:"name"`
	Email             string `json:"email"`
	TemporaryPassword string `json:"temporaryPassword"`
}

type ImportResult struct {
	TotalProcessed       int                       `json:"totalProcessed"`
	CreatedCount         int                       `json:"createdCount"`
	UpdatedCount         int                       `json:"updatedCount"`
	Errors               []string                  `json:"errors"`
	GeneratedCredentials []GeneratedUserCredential `json:"generatedCredentials,omitempty"`
	Sync                 *SyncResult               `json:"sync,omitempty"`
}

var validRoomPattern = regexp.MustCompile(`^[4-6]\.[1-9]\d?$`)

const (
	maxImportRows     = 10000
	maxUserImportRows = 500
)

func readTabularFile(reader io.Reader, filename string) ([][]string, error) {
	ext := strings.ToLower(filepath.Ext(filename))
	if ext == ".xls" {
		return nil, fmt.Errorf("ไม่รองรับไฟล์ .xls แบบเก่า กรุณาบันทึกเป็น .xlsx หรือ .csv (UTF-8)")
	}
	if ext == ".xlsx" {
		f, err := excelize.OpenReader(reader, excelize.Options{
			UnzipSizeLimit:    20 << 20, // 20MB uncompressed limit (zip-bomb defense)
			UnzipXMLSizeLimit: 10 << 20, // 10MB per XML sheet
		})
		if err != nil {
			return nil, fmt.Errorf("failed to read excel file: %w", err)
		}
		defer f.Close()

		sheets := f.GetSheetList()
		if len(sheets) == 0 {
			return nil, fmt.Errorf("excel file has no sheets")
		}
		rows, err := f.GetRows(sheets[0])
		if err != nil {
			return nil, fmt.Errorf("failed to get rows from excel: %w", err)
		}
		return rows, nil
	}
	csvReader := csv.NewReader(reader)
	csvReader.FieldsPerRecord = -1
	rows, err := csvReader.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("failed to parse csv file: %w", err)
	}
	return rows, nil
}

// ParseAndImportStudents handles both CSV and Excel (.xlsx) file uploads
func ParseAndImportStudents(reader io.Reader, filename string) (*ImportResult, error) {
	rows, err := readTabularFile(reader, filename)
	if err != nil {
		return nil, err
	}

	if len(rows) < 2 {
		return nil, fmt.Errorf("file must contain a header row and at least one data row")
	}
	if len(rows) > maxImportRows+1 {
		return nil, fmt.Errorf("จำนวนแถวเกินขีดจำกัด (%d แถว)", maxImportRows)
	}

	headerMap := mapHeaderIndices(rows[0])
	result := &ImportResult{
		Errors: make([]string, 0),
	}

	roomSeatCounters := make(map[string]int)
	affectedRooms := make(map[string]bool)
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		for i := 1; i < len(rows); i++ {
			row := rows[i]
			if len(row) == 0 || isRowEmpty(row) {
				continue
			}
			result.TotalProcessed++

			studentCode := getColumnValue(row, headerMap, "student_id", "เลขประจำตัว", "รหัสนักเรียน", "code")
			if studentCode == "" {
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่พบรหัสประจำตัวนักเรียน", i+1))
				continue
			}

			firstName := getColumnValue(row, headerMap, "first_name", "ชื่อ", "name")
			lastName := getColumnValue(row, headerMap, "last_name", "สกุล", "นามสกุล", "surname")
			prefix := getColumnValue(row, headerMap, "prefix", "คำนำหน้า", "คำนำหน้านาม")
			rawRoom := getColumnValue(row, headerMap, "room", "room_id", "ห้อง", "ห้องเรียน", "ชั้น")
			roomID := cleanRoomID(rawRoom)
			if roomID == "" || !validRoomPattern.MatchString(roomID) {
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: รูปแบบห้องเรียนไม่ถูกต้อง (%s)", i+1, rawRoom))
				continue
			}

			seatNoStr := getColumnValue(row, headerMap, "seat_no", "เลขที่", "seat")
			seatNo, _ := strconv.Atoi(seatNoStr)
			roomSeatCounters[roomID]++
			if seatNo <= 0 {
				seatNo = roomSeatCounters[roomID]
			} else if seatNo > roomSeatCounters[roomID] {
				roomSeatCounters[roomID] = seatNo
			}

			nationalID := getColumnValue(row, headerMap, "national_id", "เลขประชาชน", "เลขบัตรประชาชน")
			langGroup := getColumnValue(row, headerMap, "language_group", "ภาษาที่3", "ภาษา", "lang")
			electiveGroup := getColumnValue(row, headerMap, "elective_group", "วิชาเลือก", "elective")
			status := strings.ToUpper(strings.TrimSpace(getColumnValue(row, headerMap, "status", "สถานะ")))
			if status == "" {
				status = "ACTIVE"
			}
			switch status {
			case "ACTIVE", "TRANSFERRED", "RESIGNED", "GRADUATED", "SUSPENDED":
			default:
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: สถานะไม่ถูกต้อง (%s)", i+1, status))
				continue
			}

			spName := fmt.Sprintf("sp_student_%d", i)
			if spErr := tx.SavePoint(spName).Error; spErr != nil {
				return spErr
			}

			// Ensure room exists
			var room models.Room
			if err := tx.FirstOrCreate(&room, models.Room{
				ID:         roomID,
				GradeLevel: extractGradeLevel(roomID),
				RoomNumber: extractRoomNumber(roomID),
			}).Error; err != nil {
				_ = tx.RollbackTo(spName).Error
				_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถสร้าง/ค้นหาห้อง %s ได้", i+1, roomID))
				continue
			}

			var existing models.Student
			findErr := tx.Where("student_code = ?", studentCode).First(&existing).Error

			if findErr == gorm.ErrRecordNotFound {
				newStudent := models.Student{
					ID:            uuid.New(),
					StudentCode:   studentCode,
					NationalID:    nationalID,
					Prefix:        prefix,
					FirstName:     firstName,
					LastName:      lastName,
					RoomID:        roomID,
					SeatNo:        seatNo,
					LanguageGroup: langGroup,
					ElectiveGroup: electiveGroup,
					Status:        status,
				}
				if err := tx.Create(&newStudent).Error; err != nil {
					_ = tx.RollbackTo(spName).Error
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: บันทึกข้อมูลไม่สำเร็จ", i+1))
					continue
				}
				_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
				affectedRooms[roomID] = true
				result.CreatedCount++
			} else if findErr == nil {
				if nationalID != "" {
					existing.NationalID = nationalID
				}
				if prefix != "" {
					existing.Prefix = prefix
				}
				if firstName != "" {
					existing.FirstName = firstName
				}
				if lastName != "" {
					existing.LastName = lastName
				}
				existing.RoomID = roomID
				existing.SeatNo = seatNo
				if langGroup != "" {
					existing.LanguageGroup = langGroup
				}
				if electiveGroup != "" {
					existing.ElectiveGroup = electiveGroup
				}
				existing.Status = status
				if err := tx.Save(&existing).Error; err != nil {
					_ = tx.RollbackTo(spName).Error
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: อัปเดตข้อมูลไม่สำเร็จ", i+1))
					continue
				}
				_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
				affectedRooms[roomID] = true
				result.UpdatedCount++
			} else {
				_ = tx.RollbackTo(spName).Error
				_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ข้อผิดพลาดฐานข้อมูล", i+1))
			}
		}

		if len(affectedRooms) > 0 {
			roomList := make([]string, 0, len(affectedRooms))
			for r := range affectedRooms {
				roomList = append(roomList, r)
			}
			syncRes, syncErr := ReindexAndSyncRooms(tx, roomList)
			if syncErr != nil {
				return syncErr
			}
			result.Sync = syncRes
		}
		return nil
	})

	return result, err
}

// ParseAndImportAdvisors parses room advisors from CSV/Excel
// Supports format: Room, Advisor 1, Room, Advisor 2, Room, Advisor 3
func ParseAndImportAdvisors(reader io.Reader, filename string) (*ImportResult, error) {
	rows, err := readTabularFile(reader, filename)
	if err != nil {
		return nil, err
	}

	if len(rows) < 2 {
		return nil, fmt.Errorf("file must contain a header row and at least one data row")
	}
	if len(rows) > maxImportRows+1 {
		return nil, fmt.Errorf("จำนวนแถวเกินขีดจำกัด (%d แถว)", maxImportRows)
	}

	result := &ImportResult{
		Errors: make([]string, 0),
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		for i := 1; i < len(rows); i++ {
			row := rows[i]
			if len(row) == 0 || isRowEmpty(row) {
				continue
			}
			result.TotalProcessed++

			roomID := cleanRoomID(row[0])
			if roomID == "" || !validRoomPattern.MatchString(roomID) {
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: รูปแบบห้องเรียนไม่ถูกต้อง (%s)", i+1, row[0]))
				continue
			}

			var room models.Room
			if err := tx.FirstOrCreate(&room, models.Room{
				ID:         roomID,
				GradeLevel: extractGradeLevel(roomID),
				RoomNumber: extractRoomNumber(roomID),
			}).Error; err != nil {
				return err
			}

			if err := tx.Where("room_id = ?", roomID).Delete(&models.RoomAdvisor{}).Error; err != nil {
				return err
			}

			advisorCols := []int{1, 3, 5}
			order := 1
			for _, colIdx := range advisorCols {
				if colIdx < len(row) {
					advisorName := strings.TrimSpace(row[colIdx])
					if advisorName != "" {
						teacherUser, tErr := findOrCreateTeacher(tx, advisorName)
						if tErr != nil {
							result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถสร้างข้อมูลครู %s ได้", i+1, advisorName))
							continue
						}
						advisor := models.RoomAdvisor{
							ID:           uuid.New(),
							RoomID:       roomID,
							UserID:       teacherUser.ID,
							AdvisorOrder: order,
						}
						if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&advisor).Error; err != nil {
							return err
						}
						result.CreatedCount++
						order++
					}
				}
			}
		}

		return nil
	})

	return result, err
}

type preparedUserImport struct {
	rowNum       int
	name         string
	email        string
	department   string
	roleRaw      string
	role         string
	passwordHash string
	tempPassword string
}

// ParseAndImportUsers parses and imports users (teachers, staff, admins) from CSV or Excel (.xlsx)
func ParseAndImportUsers(reader io.Reader, filename string) (*ImportResult, error) {
	rows, err := readTabularFile(reader, filename)
	if err != nil {
		return nil, err
	}

	if len(rows) < 2 {
		return nil, fmt.Errorf("file must contain a header row and at least one data row")
	}
	if len(rows) > maxUserImportRows+1 {
		return nil, fmt.Errorf("การนำเข้าบัญชีผู้ใช้จำกัดสูงสุด %d แถวต่อครั้ง", maxUserImportRows)
	}

	headerMap := mapHeaderIndices(rows[0])
	result := &ImportResult{
		Errors:               make([]string, 0),
		GeneratedCredentials: make([]GeneratedUserCredential, 0),
	}

	// Pre-validate and hash passwords OUTSIDE the DB transaction so DB connections aren't held during scrypt
	prepared := make([]preparedUserImport, 0, len(rows)-1)
	for i := 1; i < len(rows); i++ {
		row := rows[i]
		if len(row) == 0 || isRowEmpty(row) {
			continue
		}
		result.TotalProcessed++

		name := getColumnValue(row, headerMap, "name", "ชื่อ-สกุล", "ชื่อ นามสกุล", "ชื่อ-นามสกุล", "ชื่อสกุล", "ชื่อ", "fullname")
		if name == "" {
			firstName := getColumnValue(row, headerMap, "first_name", "firstname")
			lastName := getColumnValue(row, headerMap, "last_name", "lastname", "surname")
			if firstName != "" || lastName != "" {
				name = strings.TrimSpace(firstName + " " + lastName)
			}
		}

		email := strings.ToLower(getColumnValue(row, headerMap, "email", "อีเมล", "e-mail", "mail"))
		department := getColumnValue(row, headerMap, "department", "กลุ่มสาระ", "กลุ่มสาระฯ", "กลุ่มสาระการเรียนรู้", "สาระการเรียนรู้", "กลุ่มสาระฯ/แผนก", "แผนก")
		roleRaw := strings.ToUpper(getColumnValue(row, headerMap, "role", "สิทธิ์", "บทบาท", "ตำแหน่ง", "สถานะ"))
		password := getColumnValue(row, headerMap, "password", "รหัสผ่าน", "pass")

		if name == "" {
			result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่พบชื่อ-นามสกุล", i+1))
			continue
		}

		if email == "" || !strings.Contains(email, "@") {
			result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: อีเมลไม่ถูกต้อง (%s)", i+1, email))
			continue
		}

		role := "TEACHER"
		switch roleRaw {
		case "SUPER_ADMIN", "ผู้ดูแลระบบสูงสุด":
			result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่อนุญาตให้นำเข้าบัญชี SUPER_ADMIN ผ่านไฟล์", i+1))
			continue
		case "ADMIN", "ผู้ดูแลระบบ", "แอดมิน":
			role = "ADMIN"
		case "ACADEMIC", "ฝ่ายวิชาการ", "งานวัดผล", "วิชาการ":
			role = "ACADEMIC"
		case "DEPT_HEAD", "หัวหน้ากลุ่มสาระ", "หัวหน้ากลุ่มสาระฯ", "หัวหน้ากลุ่มสาระการเรียนรู้":
			role = "DEPT_HEAD"
		case "ADVISOR", "ครูที่ปรึกษา":
			role = "ADVISOR"
		case "TEACHER", "ครู", "ครูผู้สอน", "อาจารย์":
			role = "TEACHER"
		default:
			if roleRaw != "" {
				for _, vr := range []string{"ADMIN", "ACADEMIC", "DEPT_HEAD", "TEACHER", "ADVISOR"} {
					if roleRaw == vr {
						role = vr
						break
					}
				}
			}
		}

		tempPwd := ""
		if password == "" {
			var genErr error
			tempPwd, genErr = utils.GenerateRandomPassword(12)
			if genErr != nil {
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถสุ่มรหัสผ่านชั่วคราวได้", i+1))
				continue
			}
			password = tempPwd
		} else if len(password) < 8 || len(password) > 128 {
			result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: รหัสผ่านต้องมีความยาว 8 ถึง 128 ตัวอักษร", i+1))
			continue
		}

		hash, err := utils.HashPassword(password)
		if err != nil {
			result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถเข้ารหัสรหัสผ่านได้", i+1))
			continue
		}

		prepared = append(prepared, preparedUserImport{
			rowNum:       i + 1,
			name:         name,
			email:        email,
			department:   department,
			roleRaw:      roleRaw,
			role:         role,
			passwordHash: hash,
			tempPassword: tempPwd,
		})
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		for idx, item := range prepared {
			spName := fmt.Sprintf("sp_user_%d", idx)
			if spErr := tx.SavePoint(spName).Error; spErr != nil {
				return spErr
			}

			var existing models.User
			findErr := tx.Where("LOWER(email) = ?", item.email).First(&existing).Error

			if findErr == gorm.ErrRecordNotFound {
				now := time.Now()
				newUserID := uuid.New().String()
				newUser := models.User{
					ID:            newUserID,
					Name:          item.name,
					Email:         item.email,
					Role:          item.role,
					Department:    item.department,
					EmailVerified: true,
					CreatedAt:     now,
					UpdatedAt:     now,
				}
				if err := tx.Create(&newUser).Error; err != nil {
					_ = tx.RollbackTo(spName).Error
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถสร้างผู้ใช้ได้", item.rowNum))
					continue
				}

				account := models.Account{
					ID:         uuid.New().String(),
					UserID:     newUserID,
					AccountID:  newUserID,
					ProviderID: "credential",
					Password:   item.passwordHash,
					CreatedAt:  now,
					UpdatedAt:  now,
				}
				if err := tx.Create(&account).Error; err != nil {
					_ = tx.RollbackTo(spName).Error
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถสร้างบัญชีล็อกอินได้", item.rowNum))
					continue
				}

				_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
				result.CreatedCount++
				if item.tempPassword != "" {
					result.GeneratedCredentials = append(result.GeneratedCredentials, GeneratedUserCredential{
						Name:              item.name,
						Email:             item.email,
						TemporaryPassword: item.tempPassword,
					})
				}
			} else if findErr == nil {
				// Safeguard: never demote or overwrite SUPER_ADMIN role via spreadsheet import
				if strings.EqualFold(existing.Role, "SUPER_ADMIN") && item.roleRaw != "" && !strings.EqualFold(item.role, "SUPER_ADMIN") {
					_ = tx.RollbackTo(spName).Error
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถลดสิทธิ์บัญชี SUPER_ADMIN ผ่านการนำเข้าได้", item.rowNum))
					continue
				}

				existing.Name = item.name
				if item.department != "" {
					existing.Department = item.department
				}
				if item.roleRaw != "" && !strings.EqualFold(existing.Role, "SUPER_ADMIN") {
					existing.Role = item.role
				}
				existing.UpdatedAt = time.Now()
				if err := tx.Save(&existing).Error; err != nil {
					_ = tx.RollbackTo(spName).Error
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถอัปเดตผู้ใช้ได้", item.rowNum))
					continue
				}

				var accCount int64
				tx.Model(&models.Account{}).Where("user_id = ? AND provider_id = 'credential'", existing.ID).Count(&accCount)
				if accCount == 0 {
					account := models.Account{
						ID:         uuid.New().String(),
						UserID:     existing.ID,
						AccountID:  existing.ID,
						ProviderID: "credential",
						Password:   item.passwordHash,
						CreatedAt:  time.Now(),
						UpdatedAt:  time.Now(),
					}
					if err := tx.Create(&account).Error; err != nil {
						_ = tx.RollbackTo(spName).Error
						_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
						result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถสร้างบัญชีล็อกอินได้", item.rowNum))
						continue
					}
					if item.tempPassword != "" {
						result.GeneratedCredentials = append(result.GeneratedCredentials, GeneratedUserCredential{
							Name:              item.name,
							Email:             item.email,
							TemporaryPassword: item.tempPassword,
						})
					}
				}

				_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
				result.UpdatedCount++
			} else {
				_ = tx.RollbackTo(spName).Error
				_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ข้อผิดพลาดฐานข้อมูล", item.rowNum))
			}
		}

		return nil
	})

	return result, err
}

func findOrCreateTeacher(tx *gorm.DB, name string) (models.User, error) {
	var user models.User
	err := tx.Where("name = ?", name).First(&user).Error
	if err == nil {
		return user, nil
	}

	safeID := uuid.New().String()
	placeholderEmail := fmt.Sprintf("teacher_%s@tn.ac.th", safeID[:8])

	user = models.User{
		ID:         safeID,
		Email:      placeholderEmail,
		Name:       name,
		Role:       "TEACHER",
		Department: "กลุ่มสาระการเรียนรู้",
	}
	if err := tx.Create(&user).Error; err != nil {
		return models.User{}, err
	}
	return user, nil
}

func mapHeaderIndices(headers []string) map[string]int {
	m := make(map[string]int)
	for i, h := range headers {
		// Strip UTF-8 BOM (\uFEFF) so official CSV templates match column 0 reliably
		cleaned := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\uFEFF")))
		m[cleaned] = i
	}
	return m
}

func getColumnValue(row []string, headerMap map[string]int, aliases ...string) string {
	for _, alias := range aliases {
		cleaned := strings.ToLower(alias)
		if idx, ok := headerMap[cleaned]; ok && idx < len(row) {
			return strings.TrimSpace(row[idx])
		}
	}
	return ""
}

func cleanRoomID(room string) string {
	room = strings.TrimSpace(room)
	// Replace slash with dot e.g. 4/1 -> 4.1
	room = strings.ReplaceAll(room, "/", ".")
	room = strings.TrimPrefix(room, "ม.")
	room = strings.TrimPrefix(room, "ม")
	return strings.TrimSpace(room)
}

func extractGradeLevel(roomID string) int {
	parts := strings.Split(roomID, ".")
	if len(parts) > 0 {
		lvl, _ := strconv.Atoi(parts[0])
		if lvl >= 4 && lvl <= 6 {
			return lvl
		}
	}
	return 4
}

func extractRoomNumber(roomID string) int {
	parts := strings.Split(roomID, ".")
	if len(parts) > 1 {
		num, _ := strconv.Atoi(parts[1])
		if num >= 1 && num <= 99 {
			return num
		}
	}
	return 1
}

func isRowEmpty(row []string) bool {
	for _, val := range row {
		if strings.TrimSpace(val) != "" {
			return false
		}
	}
	return true
}
