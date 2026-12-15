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

type UnmatchedAdvisorItem struct {
	RowNum       int    `json:"rowNum"`
	RoomID       string `json:"roomId"`
	AdvisorOrder int    `json:"advisorOrder"`
	RawInput     string `json:"rawInput"`
	Reason       string `json:"reason"`
}

type MatchedAdvisorNote struct {
	RowNum       int    `json:"rowNum"`
	RoomID       string `json:"roomId"`
	RawInput     string `json:"rawInput"`
	MatchedName  string `json:"matchedName"`
	MatchedEmail string `json:"matchedEmail"`
	Method       string `json:"method"` // "email", "exact_name", "normalized_name"
}

type ImportResult struct {
	TotalProcessed       int                       `json:"totalProcessed"`
	CreatedCount         int                       `json:"createdCount"`
	UpdatedCount         int                       `json:"updatedCount"`
	MergedCount          int                       `json:"mergedCount,omitempty"`
	SkippedCount         int                       `json:"skippedCount,omitempty"`
	Errors               []string                  `json:"errors"`
	Warnings             []string                  `json:"warnings,omitempty"`
	UnmatchedAdvisors    []UnmatchedAdvisorItem    `json:"unmatchedAdvisors,omitempty"`
	MatchedNotes         []MatchedAdvisorNote      `json:"matchedNotes,omitempty"`
	GeneratedCredentials []GeneratedUserCredential `json:"generatedCredentials,omitempty"`
	Sync                 *SyncResult               `json:"sync,omitempty"`
}

var (
	validRoomPattern        = regexp.MustCompile(`^[4-6]\.[1-9]\d?$`)
	placeholderEmailPattern = regexp.MustCompile(`^teacher_[0-9a-f]{8}@tn\.ac\.th$`)
	emailExtractPattern     = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)
	multiSpacePattern       = regexp.MustCompile(`\s+`)
)

// IsPlaceholderEmail returns true for legacy auto-generated placeholder accounts
func IsPlaceholderEmail(email string) bool {
	return placeholderEmailPattern.MatchString(strings.ToLower(strings.TrimSpace(email)))
}

func collapseSpaces(s string) string {
	s = strings.NewReplacer("\uFEFF", " ", "\u200B", "", "\u00A0", " ").Replace(s)
	return strings.TrimSpace(multiSpacePattern.ReplaceAllString(s, " "))
}

var namePrefixes = []string{
	"ว่าที่ร้อยตรีหญิง",
	"ว่าที่ร้อยตรี",
	"ว่าที่ ร.ต.หญิง",
	"ว่าที่ ร.ต.",
	"ว่าที่ร้อยโท",
	"ว่าที่ร้อยเอก",
	"ผู้ช่วยศาสตราจารย์",
	"รองศาสตราจารย์",
	"ศาสตราจารย์",
	"ผศ.ดร.",
	"รศ.ดร.",
	"ศ.ดร.",
	"ผศ.",
	"รศ.",
	"ศ.",
	"ดร.",
	"ดร ",
	"อาจารย์",
	"อ.",
	"คุณครู",
	"ครู",
	"นางสาว",
	"น.ส.",
	"นาง",
	"นาย",
	"ด.ช.",
	"ด.ญ.",
	"mr.",
	"mrs.",
	"ms.",
	"dr.",
}

// NormalizePersonName strips Thai/English honorific prefixes and normalizes spacing for flexible matching
func NormalizePersonName(raw string) string {
	base := strings.ToLower(collapseSpaces(raw))
	if base == "" {
		return ""
	}
	cur := base
	for {
		matched := false
		for _, p := range namePrefixes {
			if strings.HasPrefix(cur, p) {
				rest := strings.TrimSpace(strings.TrimLeft(strings.TrimPrefix(cur, p), ". "))
				if rest != "" {
					cur = rest
					matched = true
					break
				}
			}
		}
		if !matched {
			break
		}
	}
	return collapseSpaces(cur)
}

// ExtractAdvisorIdentifier extracts an email (if present) and/or person name from a single spreadsheet cell
func ExtractAdvisorIdentifier(raw string) (email string, name string) {
	cleaned := collapseSpaces(raw)
	if cleaned == "" {
		return "", ""
	}
	if match := emailExtractPattern.FindString(cleaned); match != "" {
		email = strings.ToLower(strings.TrimSpace(match))
		rem := strings.Replace(cleaned, match, " ", 1)
		rem = strings.NewReplacer("(", " ", ")", " ", "<", " ", ">", " ", "[", " ", "]", " ").Replace(rem)
		name = collapseSpaces(rem)
		return email, name
	}
	return "", cleaned
}

type advisorSlotSpec struct {
	order    int
	emailCol int
	nameCol  int
}

func isRoomHeader(h string) bool {
	switch h {
	case "ห้อง", "room", "room_id", "ห้องเรียน", "ชั้น":
		return true
	}
	return false
}

// detectAdvisorColumns supports:
// 1. Explicit email+name columns (e.g. advisor1_email, advisor1_name)
// 2. Legacy 6-column TU-North format (ห้อง, ครู1, ห้อง, ครู2, ห้อง, ครู3)
// 3. Compact 4-column format (ห้อง, อีเมลหรือชื่อครู1, อีเมลหรือชื่อครู2, อีเมลหรือชื่อครู3)
func detectAdvisorColumns(headers []string) (int, []advisorSlotSpec) {
	norm := make([]string, len(headers))
	for i, h := range headers {
		norm[i] = strings.ToLower(collapseSpaces(strings.TrimPrefix(h, "\uFEFF")))
	}

	roomCol := 0
	for i, h := range norm {
		if isRoomHeader(h) {
			roomCol = i
			break
		}
	}

	// Layout 1: Explicit email/name columns per order (1..3)
	var explicitSlots []advisorSlotSpec
	for order := 1; order <= 3; order++ {
		oStr := strconv.Itoa(order)
		emailCol, nameCol := -1, -1
		for i, h := range norm {
			if i == roomCol {
				continue
			}
			isOrderMatch := strings.Contains(h, oStr)
			if !isOrderMatch {
				continue
			}
			if strings.Contains(h, "email") || strings.Contains(h, "อีเมล") || strings.Contains(h, "mail") {
				if emailCol == -1 {
					emailCol = i
				}
			} else if strings.Contains(h, "name") || strings.Contains(h, "ชื่อ") || strings.Contains(h, "ครู") || strings.Contains(h, "advisor") {
				if nameCol == -1 {
					nameCol = i
				}
			}
		}
		if emailCol != -1 || nameCol != -1 {
			explicitSlots = append(explicitSlots, advisorSlotSpec{order: order, emailCol: emailCol, nameCol: nameCol})
		}
	}
	// Only treat as Layout 1 if both an explicit email column and an explicit name column were found separately
	hasExplicitEmail := false
	hasExplicitName := false
	for _, s := range explicitSlots {
		if s.emailCol != -1 {
			hasExplicitEmail = true
		}
		if s.nameCol != -1 {
			hasExplicitName = true
		}
	}
	if hasExplicitEmail && hasExplicitName && len(explicitSlots) > 0 {
		return roomCol, explicitSlots
	}

	// Layout 2: Legacy 6-column format (ห้อง, ครู1, ห้อง, ครู2, ห้อง, ครู3)
	if len(norm) >= 6 && isRoomHeader(norm[0]) && isRoomHeader(norm[2]) && isRoomHeader(norm[4]) {
		return 0, []advisorSlotSpec{
			{order: 1, emailCol: -1, nameCol: 1},
			{order: 2, emailCol: -1, nameCol: 3},
			{order: 3, emailCol: -1, nameCol: 5},
		}
	}

	// Layout 3: Compact 4-column format (non-room columns in order)
	var compactSlots []advisorSlotSpec
	order := 1
	for i := range norm {
		if i == roomCol || isRoomHeader(norm[i]) {
			continue
		}
		compactSlots = append(compactSlots, advisorSlotSpec{order: order, emailCol: -1, nameCol: i})
		order++
		if order > 3 {
			break
		}
	}
	if len(compactSlots) == 0 {
		compactSlots = []advisorSlotSpec{
			{order: 1, emailCol: -1, nameCol: 1},
			{order: 2, emailCol: -1, nameCol: 2},
			{order: 3, emailCol: -1, nameCol: 3},
		}
	}
	return roomCol, compactSlots
}

func pickUniqueTeacher(candidates []*models.User, rawLabel string) (*models.User, string) {
	if len(candidates) == 0 {
		return nil, ""
	}
	if len(candidates) == 1 {
		return candidates[0], ""
	}
	realUsers := make([]*models.User, 0, len(candidates))
	for _, c := range candidates {
		if !IsPlaceholderEmail(c.Email) {
			realUsers = append(realUsers, c)
		}
	}
	if len(realUsers) == 1 {
		return realUsers[0], ""
	}
	if len(realUsers) > 1 {
		return nil, fmt.Sprintf("พบชื่อ '%s' ซ้ำกัน %d บัญชี กรุณาระบุอีเมลเพื่อยืนยัน", rawLabel, len(realUsers))
	}
	return nil, fmt.Sprintf("พบชื่อ '%s' ซ้ำกัน %d บัญชี กรุณาระบุอีเมลเพื่อยืนยัน", rawLabel, len(candidates))
}

// MatchExistingTeacher resolves an existing user by email first, then exact name, then normalized name
func MatchExistingTeacher(users []models.User, email string, name string) (*models.User, string, string) {
	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	cleanName := collapseSpaces(name)

	if cleanEmail != "" {
		for i := range users {
			if strings.ToLower(strings.TrimSpace(users[i].Email)) == cleanEmail {
				return &users[i], "email", ""
			}
		}
		return nil, "", fmt.Sprintf("ไม่พบบัญชีผู้ใช้สำหรับอีเมล '%s' ในระบบ กรุณานำเข้าบัญชีผู้ใช้ก่อน", cleanEmail)
	}

	if cleanName == "" {
		return nil, "", "ไม่พบชื่อหรืออีเมลครูที่ปรึกษา"
	}

	var exactMatches []*models.User
	for i := range users {
		if strings.EqualFold(collapseSpaces(users[i].Name), cleanName) {
			exactMatches = append(exactMatches, &users[i])
		}
	}
	if len(exactMatches) > 0 {
		u, ambigErr := pickUniqueTeacher(exactMatches, cleanName)
		if ambigErr != "" {
			return nil, "", ambigErr
		}
		if u != nil {
			return u, "exact_name", ""
		}
	}

	normTarget := NormalizePersonName(cleanName)
	if normTarget != "" {
		var normMatches []*models.User
		for i := range users {
			if NormalizePersonName(users[i].Name) == normTarget {
				normMatches = append(normMatches, &users[i])
			}
		}
		if len(normMatches) > 0 {
			u, ambigErr := pickUniqueTeacher(normMatches, cleanName)
			if ambigErr != "" {
				return nil, "", ambigErr
			}
			if u != nil {
				return u, "normalized_name", ""
			}
		}
	}

	return nil, "", fmt.Sprintf("ไม่พบบัญชีผู้ใช้ '%s' ในระบบ กรุณานำเข้าบัญชีผู้ใช้ก่อนหรือระบุอีเมล", cleanName)
}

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

// ParseAndImportAdvisors parses room advisors from CSV/Excel and matches existing user accounts.
// Supports both legacy 6-column format and new 4-column email/name format. Never creates placeholder accounts.
func ParseAndImportAdvisors(reader io.Reader, filename string, actorIsSuperAdmin bool) (*ImportResult, error) {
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

	roomCol, slots := detectAdvisorColumns(rows[0])
	result := &ImportResult{
		Errors:            make([]string, 0),
		Warnings:          make([]string, 0),
		UnmatchedAdvisors: make([]UnmatchedAdvisorItem, 0),
		MatchedNotes:      make([]MatchedAdvisorNote, 0),
	}

	type resolvedAdvisorSlot struct {
		order int
		user  *models.User
	}

	err = database.DB.Transaction(func(tx *gorm.DB) error {
		var allUsers []models.User
		if err := tx.Order("name asc").Find(&allUsers).Error; err != nil {
			return err
		}

		for i := 1; i < len(rows); i++ {
			row := rows[i]
			if len(row) == 0 || isRowEmpty(row) {
				continue
			}
			result.TotalProcessed++

			rawRoom := ""
			if roomCol < len(row) {
				rawRoom = row[roomCol]
			}
			roomID := cleanRoomID(rawRoom)
			if roomID == "" || !validRoomPattern.MatchString(roomID) {
				result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: รูปแบบห้องเรียนไม่ถูกต้อง (%s)", i+1, rawRoom))
				continue
			}

			var matchedSlots []resolvedAdvisorSlot
			seenUserIDs := make(map[string]bool)
			rowHasUnmatched := false

			for _, slot := range slots {
				var rawEmailCell, rawNameCell string
				if slot.emailCol >= 0 && slot.emailCol < len(row) {
					rawEmailCell = strings.TrimSpace(row[slot.emailCol])
				}
				if slot.nameCol >= 0 && slot.nameCol < len(row) {
					rawNameCell = strings.TrimSpace(row[slot.nameCol])
				}

				if rawEmailCell == "" && rawNameCell == "" {
					continue
				}

				email, name := ExtractAdvisorIdentifier(rawEmailCell)
				_, fallbackName := ExtractAdvisorIdentifier(rawNameCell)
				if email == "" && rawNameCell != "" {
					email, name = ExtractAdvisorIdentifier(rawNameCell)
				} else if name == "" {
					name = fallbackName
				}

				rawDisplay := rawEmailCell
				if rawNameCell != "" && rawEmailCell != "" {
					rawDisplay = rawNameCell + " (" + rawEmailCell + ")"
				} else if rawNameCell != "" {
					rawDisplay = rawNameCell
				}

				matchedUser, method, reason := MatchExistingTeacher(allUsers, email, name)
				if matchedUser == nil {
					rowHasUnmatched = true
					result.SkippedCount++
					result.UnmatchedAdvisors = append(result.UnmatchedAdvisors, UnmatchedAdvisorItem{
						RowNum:       i + 1,
						RoomID:       roomID,
						AdvisorOrder: slot.order,
						RawInput:     rawDisplay,
						Reason:       reason,
					})
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d (ห้อง ม.%s คนที่ %d): %s", i+1, roomID, slot.order, reason))
					continue
				}

				if !actorIsSuperAdmin && strings.EqualFold(matchedUser.Role, "SUPER_ADMIN") {
					rowHasUnmatched = true
					result.SkippedCount++
					msg := "ไม่สามารถมอบหมายบัญชี SUPER_ADMIN ผ่านสิทธิ์ ADMIN ได้"
					result.UnmatchedAdvisors = append(result.UnmatchedAdvisors, UnmatchedAdvisorItem{
						RowNum:       i + 1,
						RoomID:       roomID,
						AdvisorOrder: slot.order,
						RawInput:     rawDisplay,
						Reason:       msg,
					})
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d (ห้อง ม.%s คนที่ %d): %s", i+1, roomID, slot.order, msg))
					continue
				}

				if seenUserIDs[matchedUser.ID] {
					result.Warnings = append(result.Warnings, fmt.Sprintf("แถวที่ %d (ห้อง ม.%s): ข้ามครูที่ปรึกษาซ้ำในห้องเดียวกัน (%s)", i+1, roomID, matchedUser.Name))
					continue
				}
				seenUserIDs[matchedUser.ID] = true

				if method == "normalized_name" {
					result.MatchedNotes = append(result.MatchedNotes, MatchedAdvisorNote{
						RowNum:       i + 1,
						RoomID:       roomID,
						RawInput:     rawDisplay,
						MatchedName:  matchedUser.Name,
						MatchedEmail: matchedUser.Email,
						Method:       method,
					})
				}

				matchedSlots = append(matchedSlots, resolvedAdvisorSlot{
					order: slot.order,
					user:  matchedUser,
				})
			}

			if len(matchedSlots) == 0 {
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

			if !rowHasUnmatched {
				if err := tx.Where("room_id = ?", roomID).Delete(&models.RoomAdvisor{}).Error; err != nil {
					return err
				}
				for _, ms := range matchedSlots {
					advisor := models.RoomAdvisor{
						ID:           uuid.New(),
						RoomID:       roomID,
						UserID:       ms.user.ID,
						AdvisorOrder: ms.order,
					}
					if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&advisor).Error; err != nil {
						return err
					}
					result.CreatedCount++
				}
			} else {
				// Partial match: preserve existing assignments for unmatched slots while upserting valid slots safely
				for _, ms := range matchedSlots {
					if err := tx.Where("room_id = ? AND user_id = ? AND advisor_order <> ?", roomID, ms.user.ID, ms.order).Delete(&models.RoomAdvisor{}).Error; err != nil {
						return err
					}
					var existing models.RoomAdvisor
					if err := tx.Where("room_id = ? AND advisor_order = ?", roomID, ms.order).First(&existing).Error; err == nil {
						existing.UserID = ms.user.ID
						if err := tx.Save(&existing).Error; err != nil {
							return err
						}
					} else {
						advisor := models.RoomAdvisor{
							ID:           uuid.New(),
							RoomID:       roomID,
							UserID:       ms.user.ID,
							AdvisorOrder: ms.order,
						}
						if err := tx.Create(&advisor).Error; err != nil {
							return err
						}
					}
					result.CreatedCount++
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
				// Auto-merge legacy placeholder account (teacher_<8hex>@tn.ac.th with no credential account) if name uniquely matches
				var placeholderCandidates []models.User
				tx.Where("email LIKE 'teacher_%@tn.ac.th'").Find(&placeholderCandidates)
				var matchedPlaceholder *models.User
				normImportName := NormalizePersonName(item.name)
				ambiguousPlaceholder := false
				for pi := range placeholderCandidates {
					cand := &placeholderCandidates[pi]
					if !IsPlaceholderEmail(cand.Email) || strings.EqualFold(cand.Role, "SUPER_ADMIN") {
						continue
					}
					if normImportName == "" || NormalizePersonName(cand.Name) != normImportName {
						continue
					}
					var accCount int64
					tx.Model(&models.Account{}).Where("user_id = ?", cand.ID).Count(&accCount)
					if accCount > 0 {
						continue
					}
					if matchedPlaceholder != nil {
						ambiguousPlaceholder = true
						break
					}
					matchedPlaceholder = cand
				}

				if matchedPlaceholder != nil && !ambiguousPlaceholder {
					oldEmail := matchedPlaceholder.Email
					matchedPlaceholder.Email = item.email
					matchedPlaceholder.Name = item.name
					matchedPlaceholder.Role = item.role
					if item.department != "" {
						matchedPlaceholder.Department = item.department
					}
					matchedPlaceholder.EmailVerified = true
					matchedPlaceholder.UpdatedAt = now
					if err := tx.Save(matchedPlaceholder).Error; err != nil {
						_ = tx.RollbackTo(spName).Error
						_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
						result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถเชื่อมบัญชีชั่วคราวเดิมได้", item.rowNum))
						continue
					}
					account := models.Account{
						ID:         uuid.New().String(),
						UserID:     matchedPlaceholder.ID,
						AccountID:  matchedPlaceholder.ID,
						ProviderID: "credential",
						Password:   item.passwordHash,
						CreatedAt:  now,
						UpdatedAt:  now,
					}
					if err := tx.Create(&account).Error; err != nil {
						_ = tx.RollbackTo(spName).Error
						_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
						result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถสร้างบัญชีล็อกอินหลังเชื่อมบัญชีได้", item.rowNum))
						continue
					}
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.MergedCount++
					result.UpdatedCount++
					result.Warnings = append(result.Warnings, fmt.Sprintf("แถวที่ %d: เชื่อมบัญชีชั่วคราวเดิม (%s) เข้ากับ %s อัตโนมัติ", item.rowNum, oldEmail, item.email))
					if item.tempPassword != "" {
						result.GeneratedCredentials = append(result.GeneratedCredentials, GeneratedUserCredential{
							Name:              item.name,
							Email:             item.email,
							TemporaryPassword: item.tempPassword,
						})
					}
					continue
				}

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
				// Safeguard: never modify or demote SUPER_ADMIN via spreadsheet import
				if strings.EqualFold(existing.Role, "SUPER_ADMIN") {
					_ = tx.RollbackTo(spName).Error
					_ = tx.Exec("RELEASE SAVEPOINT " + spName).Error
					result.Errors = append(result.Errors, fmt.Sprintf("แถวที่ %d: ไม่สามารถแก้ไขบัญชีผู้ดูแลระบบสูงสุด (SUPER_ADMIN) ผ่านการนำเข้าไฟล์ได้", item.rowNum))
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
