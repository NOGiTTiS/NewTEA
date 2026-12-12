package services

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"newtea-backend/internal/models"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// SyncResult summarizes student seat reindexing and course enrollment synchronization
type SyncResult struct {
	ReindexedStudents  int `json:"reindexedStudents"`
	CoursesScanned     int `json:"coursesScanned"`
	EnrollmentsAdded   int `json:"enrollmentsAdded"`
	EnrollmentsUpdated int `json:"enrollmentsUpdated"`
	EnrollmentsRemoved int `json:"enrollmentsRemoved"`
}

// IsStudentActive returns true when a student's master status is ACTIVE.
func IsStudentActive(status string) bool {
	return strings.EqualFold(strings.TrimSpace(status), "ACTIVE")
}

// EnrollmentStatusForStudent maps a student's master status to the corresponding course_enrollments.status.
func EnrollmentStatusForStudent(studentStatus string) string {
	if IsStudentActive(studentStatus) {
		return "ENROLLED"
	}
	if s := strings.ToUpper(strings.TrimSpace(studentStatus)); s != "" {
		return s
	}
	return "INACTIVE"
}

// GenderRankFromPrefix returns SGS gender ordering rank: 1 = Male, 2 = Female, 3 = Other/Unknown
func GenderRankFromPrefix(prefix string) int {
	p := strings.ToLower(strings.TrimSpace(prefix))
	if p == "" {
		return 3
	}

	// Check female prefixes first so "นาง"/"นางสาว" never collide with anything
	switch {
	case p == "นางสาว", p == "น.ส.", p == "นส.", p == "ด.ญ.", p == "ดญ.", p == "เด็กหญิง", p == "นาง",
		p == "miss", p == "ms.", p == "ms", p == "mrs.", p == "mrs",
		strings.HasPrefix(p, "นางสาว"), strings.HasPrefix(p, "น.ส"), strings.HasPrefix(p, "ด.ญ"), strings.HasPrefix(p, "เด็กหญิง"), strings.HasPrefix(p, "นาง"):
		return 2
	case p == "นาย", p == "ด.ช.", p == "ดช.", p == "เด็กชาย",
		p == "mr.", p == "mr", p == "master",
		strings.HasPrefix(p, "นาย"), strings.HasPrefix(p, "ด.ช"), strings.HasPrefix(p, "เด็กชาย"):
		return 1
	default:
		return 3
	}
}

// CompareStudentCodesNumeric compares two student codes numerically when possible, falling back to lexical order
func CompareStudentCodesNumeric(a, b string) int {
	ta := strings.TrimSpace(a)
	tb := strings.TrimSpace(b)
	na, errA := strconv.ParseInt(ta, 10, 64)
	nb, errB := strconv.ParseInt(tb, 10, 64)
	if errA == nil && errB == nil {
		if na < nb {
			return -1
		}
		if na > nb {
			return 1
		}
		return 0
	}
	return strings.Compare(ta, tb)
}

// SortStudentsBySGS sorts students in-place according to SGS order:
// 1. Male (นาย / ด.ช. / Mr.) ordered by student_code ASC
// 2. Female (นางสาว / น.ส. / ด.ญ. / นาง / Miss / Ms.) ordered by student_code ASC
// 3. Any other/unspecified prefix ordered by student_code ASC
func SortStudentsBySGS(students []models.Student) {
	sort.SliceStable(students, func(i, j int) bool {
		ri := GenderRankFromPrefix(students[i].Prefix)
		rj := GenderRankFromPrefix(students[j].Prefix)
		if ri != rj {
			return ri < rj
		}
		cmp := CompareStudentCodesNumeric(students[i].StudentCode, students[j].StudentCode)
		if cmp != 0 {
			return cmp < 0
		}
		if students[i].StudentCode != students[j].StudentCode {
			return students[i].StudentCode < students[j].StudentCode
		}
		return students[i].FirstName < students[j].FirstName
	})
}

func parseCourseTargetRooms(raw string) []string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "[]" {
		return nil
	}
	var rooms []string
	if err := json.Unmarshal([]byte(trimmed), &rooms); err != nil {
		return nil
	}
	out := make([]string, 0, len(rooms))
	for _, r := range rooms {
		if tr := strings.TrimSpace(r); tr != "" {
			out = append(out, tr)
		}
	}
	return out
}

// DoesStudentMatchCourse determines whether an ACTIVE student matches the course's target audience
func DoesStudentMatchCourse(student models.Student, course models.Course) bool {
	if !strings.EqualFold(strings.TrimSpace(student.Status), "ACTIVE") {
		return false
	}

	targetRooms := parseCourseTargetRooms(course.TargetRooms)
	if len(targetRooms) > 0 {
		matchedRoom := false
		for _, r := range targetRooms {
			if r == strings.TrimSpace(student.RoomID) {
				matchedRoom = true
				break
			}
		}
		if !matchedRoom {
			return false
		}
	}

	switch strings.ToUpper(strings.TrimSpace(course.TargetGroupType)) {
	case "LANGUAGE_GROUP":
		sub := strings.TrimSpace(course.TargetSubgroup)
		if sub != "" && strings.TrimSpace(student.LanguageGroup) != sub {
			return false
		}
	case "ELECTIVE_GROUP":
		sub := strings.TrimSpace(course.TargetSubgroup)
		if sub != "" && strings.TrimSpace(student.ElectiveGroup) != sub {
			return false
		}
	}
	return true
}

// GetActiveTermID returns the currently active AcademicTerm ID, if one exists
func GetActiveTermID(tx *gorm.DB) (uuid.UUID, bool) {
	var term models.AcademicTerm
	if err := tx.Where("is_active = ?", true).First(&term).Error; err != nil {
		return uuid.Nil, false
	}
	return term.ID, true
}

// ReindexRoomSeatNumbersBySGS re-numbers all non-graduated students in a room according to SGS order
// (ACTIVE students first 1..K, then inactive students K+1..N) and updates seat_no, room_id, and status
// in all enrollments belonging to the active term.
func ReindexRoomSeatNumbersBySGS(tx *gorm.DB, roomID string) (int, error) {
	var students []models.Student
	if err := tx.Where("room_id = ? AND status <> ?", roomID, "GRADUATED").Find(&students).Error; err != nil {
		return 0, err
	}
	if len(students) == 0 {
		return 0, nil
	}

	activeStudents := make([]models.Student, 0, len(students))
	inactiveStudents := make([]models.Student, 0)
	for _, s := range students {
		if IsStudentActive(s.Status) {
			activeStudents = append(activeStudents, s)
		} else {
			inactiveStudents = append(inactiveStudents, s)
		}
	}

	SortStudentsBySGS(activeStudents)
	SortStudentsBySGS(inactiveStudents)

	ordered := make([]models.Student, 0, len(students))
	ordered = append(ordered, activeStudents...)
	ordered = append(ordered, inactiveStudents...)

	activeTermID, hasActiveTerm := GetActiveTermID(tx)
	var activeCourseIDs []uuid.UUID
	if hasActiveTerm {
		_ = tx.Model(&models.Course{}).Where("term_id = ?", activeTermID).Pluck("id", &activeCourseIDs).Error
	}

	for i := range ordered {
		newSeat := i + 1
		if ordered[i].SeatNo != newSeat {
			if err := tx.Model(&models.Student{}).Where("id = ?", ordered[i].ID).Update("seat_no", newSeat).Error; err != nil {
				return 0, err
			}
			ordered[i].SeatNo = newSeat
		}

		if len(activeCourseIDs) > 0 {
			if err := tx.Model(&models.CourseEnrollment{}).
				Where("student_id = ? AND course_id IN (?)", ordered[i].ID, activeCourseIDs).
				Updates(map[string]interface{}{
					"seat_no": newSeat,
					"room_id": ordered[i].RoomID,
					"status":  EnrollmentStatusForStudent(ordered[i].Status),
				}).Error; err != nil {
				return 0, err
			}
		}
	}

	return len(ordered), nil
}

func createEnrollmentWithDefaultEval(tx *gorm.DB, course models.Course, student models.Student) (bool, error) {
	maxP1 := course.AttendanceMaxPeriod1
	maxP2 := course.AttendanceMaxPeriod2
	if maxP1 <= 0 && maxP2 <= 0 {
		maxP1 = float64(course.TotalHours) / 2.0
		maxP2 = float64(course.TotalHours) / 2.0
	}

	enrollID := uuid.New()
	enroll := models.CourseEnrollment{
		ID:        enrollID,
		CourseID:  course.ID,
		StudentID: student.ID,
		RoomID:    student.RoomID,
		SeatNo:    student.SeatNo,
		Status:    "ENROLLED",
	}

	res := tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "course_id"}, {Name: "student_id"}},
		DoNothing: true,
	}).Create(&enroll)
	if res.Error != nil {
		return false, res.Error
	}
	if res.RowsAffected == 0 {
		return false, nil
	}

	eval := models.StudentEvaluation{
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
	}
	if err := tx.Create(&eval).Error; err != nil {
		return false, err
	}
	return true, nil
}

func canSafelyDropEnrollment(tx *gorm.DB, enrollmentID uuid.UUID) (bool, error) {
	var scoreCount int64
	if err := tx.Model(&models.StudentScore{}).Where("enrollment_id = ?", enrollmentID).Count(&scoreCount).Error; err != nil {
		return false, err
	}
	if scoreCount > 0 {
		return false, nil
	}

	var eval models.StudentEvaluation
	if err := tx.Where("enrollment_id = ?", enrollmentID).First(&eval).Error; err == nil {
		if eval.TotalScore > 0 || eval.IsOverridden || strings.TrimSpace(eval.SpecialGrade) != "" {
			return false, nil
		}
	}
	return true, nil
}

// SyncStudentToActiveCourses enrolls a student into all matching courses in the active term,
// updates room/seat changes, and optionally prunes unmatched enrollments that have no recorded scores.
func SyncStudentToActiveCourses(tx *gorm.DB, student models.Student, pruneUnmatched bool) (*SyncResult, error) {
	result := &SyncResult{}
	activeTermID, ok := GetActiveTermID(tx)
	if !ok {
		return result, nil
	}

	var courses []models.Course
	if err := tx.Where("term_id = ?", activeTermID).Find(&courses).Error; err != nil {
		return nil, err
	}
	result.CoursesScanned = len(courses)
	if len(courses) == 0 {
		return result, nil
	}

	courseIDs := make([]uuid.UUID, len(courses))
	for i, c := range courses {
		courseIDs[i] = c.ID
	}

	var existing []models.CourseEnrollment
	if err := tx.Where("student_id = ? AND course_id IN (?)", student.ID, courseIDs).Find(&existing).Error; err != nil {
		return nil, err
	}
	existingMap := make(map[uuid.UUID]models.CourseEnrollment, len(existing))
	for _, e := range existing {
		existingMap[e.CourseID] = e
	}

	desiredStatus := EnrollmentStatusForStudent(student.Status)
	for _, c := range courses {
		matches := DoesStudentMatchCourse(student, c)
		if enroll, found := existingMap[c.ID]; found {
			if matches {
				if enroll.RoomID != student.RoomID || enroll.SeatNo != student.SeatNo || enroll.Status != "ENROLLED" {
					if err := tx.Model(&models.CourseEnrollment{}).Where("id = ?", enroll.ID).Updates(map[string]interface{}{
						"room_id": student.RoomID,
						"seat_no": student.SeatNo,
						"status":  "ENROLLED",
					}).Error; err != nil {
						return nil, err
					}
					result.EnrollmentsUpdated++
				}
			} else if pruneUnmatched && IsStudentActive(student.Status) {
				safe, err := canSafelyDropEnrollment(tx, enroll.ID)
				if err != nil {
					return nil, err
				}
				if safe {
					if err := tx.Delete(&models.CourseEnrollment{}, "id = ?", enroll.ID).Error; err != nil {
						return nil, err
					}
					result.EnrollmentsRemoved++
				} else if enroll.RoomID != student.RoomID || enroll.SeatNo != student.SeatNo || enroll.Status != "ENROLLED" {
					if err := tx.Model(&models.CourseEnrollment{}).Where("id = ?", enroll.ID).Updates(map[string]interface{}{
						"room_id": student.RoomID,
						"seat_no": student.SeatNo,
						"status":  "ENROLLED",
					}).Error; err != nil {
						return nil, err
					}
					result.EnrollmentsUpdated++
				}
			} else if enroll.RoomID != student.RoomID || enroll.SeatNo != student.SeatNo || enroll.Status != desiredStatus {
				if err := tx.Model(&models.CourseEnrollment{}).Where("id = ?", enroll.ID).Updates(map[string]interface{}{
					"room_id": student.RoomID,
					"seat_no": student.SeatNo,
					"status":  desiredStatus,
				}).Error; err != nil {
					return nil, err
				}
				result.EnrollmentsUpdated++
			}
		} else if matches {
			created, err := createEnrollmentWithDefaultEval(tx, c, student)
			if err != nil {
				return nil, err
			}
			if created {
				result.EnrollmentsAdded++
			}
		}
	}

	return result, nil
}

// SyncCourseEnrollments synchronizes a single course's enrollments with current students & SGS seat numbers
func SyncCourseEnrollments(tx *gorm.DB, courseID uuid.UUID) (*SyncResult, error) {
	result := &SyncResult{CoursesScanned: 1}

	var course models.Course
	if err := tx.Where("id = ?", courseID).First(&course).Error; err != nil {
		return nil, err
	}

	// Find candidate ACTIVE students matching course criteria
	studentQuery := tx.Model(&models.Student{}).Where("status = ?", "ACTIVE")
	targetRooms := parseCourseTargetRooms(course.TargetRooms)
	if len(targetRooms) > 0 {
		studentQuery = studentQuery.Where("room_id IN (?)", targetRooms)
	}
	switch strings.ToUpper(strings.TrimSpace(course.TargetGroupType)) {
	case "LANGUAGE_GROUP":
		if sub := strings.TrimSpace(course.TargetSubgroup); sub != "" {
			studentQuery = studentQuery.Where("language_group = ?", sub)
		}
	case "ELECTIVE_GROUP":
		if sub := strings.TrimSpace(course.TargetSubgroup); sub != "" {
			studentQuery = studentQuery.Where("elective_group = ?", sub)
		}
	}

	var matchedStudents []models.Student
	if err := studentQuery.Find(&matchedStudents).Error; err != nil {
		return nil, err
	}
	SortStudentsBySGS(matchedStudents)

	// Load existing enrollments for this course with student details
	var existing []models.CourseEnrollment
	if err := tx.Preload("Student").Where("course_id = ?", course.ID).Find(&existing).Error; err != nil {
		return nil, err
	}
	existingByStudent := make(map[uuid.UUID]models.CourseEnrollment, len(existing))
	for _, e := range existing {
		existingByStudent[e.StudentID] = e
	}

	// 1. Add missing matching ACTIVE students
	for _, s := range matchedStudents {
		if _, found := existingByStudent[s.ID]; !found {
			created, err := createEnrollmentWithDefaultEval(tx, course, s)
			if err != nil {
				return nil, err
			}
			if created {
				result.EnrollmentsAdded++
			}
		}
	}

	activeTermID, hasActiveTerm := GetActiveTermID(tx)
	isActiveTermCourse := hasActiveTerm && course.TermID == activeTermID

	// 2. Sync room_id / seat_no / status for existing enrollments (and safely prune moved ACTIVE students without scores)
	for _, e := range existing {
		if e.Student.ID == uuid.Nil {
			continue
		}
		desiredStatus := e.Status
		if isActiveTermCourse {
			desiredStatus = EnrollmentStatusForStudent(e.Student.Status)
		}
		if e.RoomID != e.Student.RoomID || e.SeatNo != e.Student.SeatNo || e.Status != desiredStatus {
			if err := tx.Model(&models.CourseEnrollment{}).Where("id = ?", e.ID).Updates(map[string]interface{}{
				"room_id": e.Student.RoomID,
				"seat_no": e.Student.SeatNo,
				"status":  desiredStatus,
			}).Error; err != nil {
				return nil, err
			}
			result.EnrollmentsUpdated++
		}
		if IsStudentActive(e.Student.Status) && !DoesStudentMatchCourse(e.Student, course) {
			safe, err := canSafelyDropEnrollment(tx, e.ID)
			if err != nil {
				return nil, err
			}
			if safe {
				if err := tx.Delete(&models.CourseEnrollment{}, "id = ?", e.ID).Error; err != nil {
					return nil, err
				}
				result.EnrollmentsRemoved++
			}
		}
	}

	return result, nil
}

// ReindexAndSyncRooms reindexes specified rooms (or all non-graduated rooms when empty) by SGS order
// and synchronizes those students into all matching courses in the active term.
func ReindexAndSyncRooms(tx *gorm.DB, roomIDs []string) (*SyncResult, error) {
	result := &SyncResult{}
	targetRooms := roomIDs
	if len(targetRooms) == 0 {
		if err := tx.Model(&models.Student{}).
			Where("status <> ?", "GRADUATED").
			Distinct("room_id").
			Pluck("room_id", &targetRooms).Error; err != nil {
			return nil, err
		}
	}

	seen := make(map[string]bool, len(targetRooms))
	uniqueRooms := make([]string, 0, len(targetRooms))
	for _, r := range targetRooms {
		tr := strings.TrimSpace(r)
		if tr != "" && !seen[tr] {
			seen[tr] = true
			uniqueRooms = append(uniqueRooms, tr)
		}
	}

	for _, roomID := range uniqueRooms {
		count, err := ReindexRoomSeatNumbersBySGS(tx, roomID)
		if err != nil {
			return nil, err
		}
		result.ReindexedStudents += count
	}

	if len(uniqueRooms) == 0 {
		return result, nil
	}

	var students []models.Student
	if err := tx.Where("room_id IN (?) AND status = ?", uniqueRooms, "ACTIVE").Find(&students).Error; err != nil {
		return nil, err
	}

	for _, s := range students {
		sr, err := SyncStudentToActiveCourses(tx, s, false)
		if err != nil {
			return nil, err
		}
		if sr.CoursesScanned > result.CoursesScanned {
			result.CoursesScanned = sr.CoursesScanned
		}
		result.EnrollmentsAdded += sr.EnrollmentsAdded
		result.EnrollmentsUpdated += sr.EnrollmentsUpdated
		result.EnrollmentsRemoved += sr.EnrollmentsRemoved
	}

	return result, nil
}

// SyncActiveTermEnrollmentStatuses aligns active-term course_enrollments.status with students.status
// and reindexes affected rooms so inactive students (TRANSFERRED, RESIGNED, SUSPENDED) are excluded
// from gradebooks, PP5, and reports while preserving historical term records untouched.
func SyncActiveTermEnrollmentStatuses(db *gorm.DB) error {
	if db == nil {
		return nil
	}
	activeTermID, ok := GetActiveTermID(db)
	if !ok {
		return nil
	}

	return db.Transaction(func(tx *gorm.DB) error {
		var affectedRooms []string
		if err := tx.Raw(`
			SELECT DISTINCT s.room_id
			FROM course_enrollments ce
			JOIN courses c ON c.id = ce.course_id
			JOIN students s ON s.id = ce.student_id
			WHERE c.term_id = ?
			  AND (
				(UPPER(TRIM(s.status)) = 'ACTIVE' AND ce.status <> 'ENROLLED')
				OR (UPPER(TRIM(s.status)) <> 'ACTIVE' AND ce.status <> UPPER(TRIM(s.status)))
			  )
		`, activeTermID).Scan(&affectedRooms).Error; err != nil {
			return fmt.Errorf("failed to find mismatched enrollment rooms: %w", err)
		}

		if len(affectedRooms) == 0 {
			return nil
		}

		now := time.Now()
		if err := tx.Exec(`
			UPDATE course_enrollments ce
			SET status = UPPER(TRIM(s.status)), updated_at = ?
			FROM students s, courses c
			WHERE ce.student_id = s.id AND ce.course_id = c.id
			  AND c.term_id = ?
			  AND UPPER(TRIM(s.status)) <> 'ACTIVE'
			  AND ce.status <> UPPER(TRIM(s.status))
		`, now, activeTermID).Error; err != nil {
			return fmt.Errorf("failed to mark inactive enrollments: %w", err)
		}

		if err := tx.Exec(`
			UPDATE course_enrollments ce
			SET status = 'ENROLLED', updated_at = ?
			FROM students s, courses c
			WHERE ce.student_id = s.id AND ce.course_id = c.id
			  AND c.term_id = ?
			  AND UPPER(TRIM(s.status)) = 'ACTIVE'
			  AND ce.status <> 'ENROLLED'
		`, now, activeTermID).Error; err != nil {
			return fmt.Errorf("failed to restore active enrollments: %w", err)
		}

		for _, roomID := range affectedRooms {
			trimmed := strings.TrimSpace(roomID)
			if trimmed == "" {
				continue
			}
			if _, err := ReindexRoomSeatNumbersBySGS(tx, trimmed); err != nil {
				return err
			}
		}

		return nil
	})
}
