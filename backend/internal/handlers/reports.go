package handlers

import (
	"fmt"
	"log"
	"math"
	"sort"
	"strings"

	"newtea-backend/internal/database"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/models"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// GradeDistributionDTO holds counts of each grade level
type GradeDistributionDTO struct {
	Grade4   int `json:"grade4"`
	Grade35  int `json:"grade35"`
	Grade3   int `json:"grade3"`
	Grade25  int `json:"grade25"`
	Grade2   int `json:"grade2"`
	Grade15  int `json:"grade15"`
	Grade1   int `json:"grade1"`
	Grade0   int `json:"grade0"`
	GradeMs  int `json:"gradeMs"`
	GradeR   int `json:"gradeR"`
	GradeP   int `json:"gradeP"`
	GradeMp  int `json:"gradeMp"`
}

// DepartmentPerformanceDTO holds stats for a department
type DepartmentPerformanceDTO struct {
	Department         string  `json:"department"`
	CourseCount        int     `json:"courseCount"`
	EnrolledCount      int     `json:"enrolledCount"`
	EvaluatedCount     int     `json:"evaluatedCount"`
	QualityCount       int     `json:"qualityCount"` // grade >= 3
	QualityPercentage  float64 `json:"qualityPercentage"`
	AverageGPA         float64 `json:"averageGPA"`
	FailureCount       int     `json:"failureCount"` // 0, ร, มส
}

// GradeLevelPerformanceDTO holds stats for a grade level (4, 5, 6)
type GradeLevelPerformanceDTO struct {
	GradeLevel        int     `json:"gradeLevel"` // 4, 5, 6
	CourseCount       int     `json:"courseCount"`
	EnrolledCount     int     `json:"enrolledCount"`
	EvaluatedCount    int     `json:"evaluatedCount"`
	QualityCount      int     `json:"qualityCount"`
	QualityPercentage float64 `json:"qualityPercentage"`
	AverageGPA        float64 `json:"averageGPA"`
	FailureCount      int     `json:"failureCount"`
}

// AcademicPerformanceResponse holds the complete performance analytics
type AcademicPerformanceResponse struct {
	TermID             uuid.UUID                    `json:"termId"`
	Year               int                          `json:"year"`
	Semester           int                          `json:"semester"`
	TotalCourses       int                          `json:"totalCourses"`
	TotalEnrolled      int                          `json:"totalEnrolled"`
	TotalEvaluated     int                          `json:"totalEvaluated"`
	QualityGradeCount  int                          `json:"qualityGradeCount"` // grade >= 3.0
	QualityPercentage  float64                      `json:"qualityPercentage"`
	AverageGPA         float64                      `json:"averageGPA"`
	TotalFailureCount  int                          `json:"totalFailureCount"`
	Distribution       GradeDistributionDTO         `json:"distribution"`
	DepartmentStats    []DepartmentPerformanceDTO   `json:"departmentStats"`
	GradeLevelStats    []GradeLevelPerformanceDTO   `json:"gradeLevelStats"`
}

// GetAcademicPerformanceReport computes school-wide grade distribution and performance KPIs
func GetAcademicPerformanceReport(c *fiber.Ctx) error {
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

	var targetTerm models.AcademicTerm
	if termIDQuery != "" {
		if termUUID, err := uuid.Parse(termIDQuery); err == nil {
			database.DB.Where("id = ?", termUUID).First(&targetTerm)
		}
	}
	if targetTerm.ID == uuid.Nil {
		database.DB.Where("is_active = ?", true).First(&targetTerm)
	}
	if targetTerm.ID == uuid.Nil {
		database.DB.Order("year desc, semester desc").First(&targetTerm)
	}

	// Count courses matching term/dept
	var totalCourses int64
	courseCountQ := database.DB.Model(&models.Course{}).Where("term_id = ?", targetTerm.ID)
	if deptQuery != "" && deptQuery != "ALL" {
		courseCountQ = courseCountQ.Where("department = ?", deptQuery)
	}
	if err := courseCountQ.Count(&totalCourses).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดข้อมูลรายวิชาได้", err)
	}

	if totalCourses == 0 {
		return c.JSON(AcademicPerformanceResponse{
			TermID:          targetTerm.ID,
			Year:            targetTerm.Year,
			Semester:        targetTerm.Semester,
			TotalCourses:    0,
			DepartmentStats: []DepartmentPerformanceDTO{},
			GradeLevelStats: []GradeLevelPerformanceDTO{},
		})
	}

	// Build shared WHERE clause for SQL aggregation (avoids loading 30k+ rows into Go memory)
	whereParts := []string{"c.term_id = ?", "ce.status = 'ENROLLED'"}
	args := []interface{}{targetTerm.ID}
	if targetTerm.IsActive {
		whereParts = append(whereParts, "UPPER(TRIM(s.status)) = 'ACTIVE'")
	}
	if deptQuery != "" && deptQuery != "ALL" {
		whereParts = append(whereParts, "c.department = ?")
		args = append(args, deptQuery)
	}
	if gradeQuery != "" && gradeQuery != "ALL" {
		whereParts = append(whereParts, "ce.room_id LIKE ?")
		args = append(args, gradeQuery+".%")
	}
	whereSQL := strings.Join(whereParts, " AND ")

	// Evaluated condition: exclude newly created unscored enrollments (total_score = 0, no special_grade, no student_scores)
	evalCond := `(se.id IS NOT NULL AND (se.total_score > 0 OR COALESCE(TRIM(se.special_grade), '') <> '' OR EXISTS (SELECT 1 FROM student_scores ss WHERE ss.enrollment_id = ce.id)))`

	type overallRow struct {
		TotalEnrolled  int     `gorm:"column:total_enrolled"`
		TotalEvaluated int     `gorm:"column:total_evaluated"`
		QualityCount   int     `gorm:"column:quality_count"`
		FailureCount   int     `gorm:"column:failure_count"`
		NumericCount   int     `gorm:"column:numeric_count"`
		GPASum         float64 `gorm:"column:gpa_sum"`
		Grade4         int     `gorm:"column:grade_4"`
		Grade35        int     `gorm:"column:grade_35"`
		Grade3         int     `gorm:"column:grade_3"`
		Grade25        int     `gorm:"column:grade_25"`
		Grade2         int     `gorm:"column:grade_2"`
		Grade15        int     `gorm:"column:grade_15"`
		Grade1         int     `gorm:"column:grade_1"`
		Grade0         int     `gorm:"column:grade_0"`
		GradeR         int     `gorm:"column:grade_r"`
		GradeMs        int     `gorm:"column:grade_ms"`
		GradeP         int     `gorm:"column:grade_p"`
		GradeMp        int     `gorm:"column:grade_mp"`
	}

	overallSQL := fmt.Sprintf(`
		SELECT
			COUNT(ce.id) AS total_enrolled,
			COUNT(*) FILTER (WHERE %[1]s) AS total_evaluated,
			COUNT(*) FILTER (WHERE %[1]s AND (TRIM(se.special_grade) = 'ผ' OR (COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('3','3.5','4')))) AS quality_count,
			COUNT(*) FILTER (WHERE %[1]s AND (TRIM(se.special_grade) IN ('มส','ร','มผ') OR (COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '0'))) AS failure_count,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('0','1','1.5','2','2.5','3','3.5','4')) AS numeric_count,
			COALESCE(SUM(CASE WHEN %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('0','1','1.5','2','2.5','3','3.5','4') THEN TRIM(se.grade)::double precision ELSE 0 END), 0) AS gpa_sum,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '4') AS grade_4,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '3.5') AS grade_35,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '3') AS grade_3,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '2.5') AS grade_25,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '2') AS grade_2,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '1.5') AS grade_15,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '1') AS grade_1,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '0') AS grade_0,
			COUNT(*) FILTER (WHERE %[1]s AND TRIM(se.special_grade) = 'ร') AS grade_r,
			COUNT(*) FILTER (WHERE %[1]s AND TRIM(se.special_grade) = 'มส') AS grade_ms,
			COUNT(*) FILTER (WHERE %[1]s AND TRIM(se.special_grade) = 'ผ') AS grade_p,
			COUNT(*) FILTER (WHERE %[1]s AND TRIM(se.special_grade) = 'มผ') AS grade_mp
		FROM course_enrollments ce
		JOIN courses c ON c.id = ce.course_id
		JOIN students s ON s.id = ce.student_id
		LEFT JOIN student_evaluations se ON se.enrollment_id = ce.id
		WHERE %s
	`, evalCond, whereSQL)

	var ov overallRow
	if err := database.DB.Raw(overallSQL, args...).Scan(&ov).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถสรุปผลสัมฤทธิ์ทางการเรียนได้", err)
	}

	dist := GradeDistributionDTO{
		Grade4:  ov.Grade4,
		Grade35: ov.Grade35,
		Grade3:  ov.Grade3,
		Grade25: ov.Grade25,
		Grade2:  ov.Grade2,
		Grade15: ov.Grade15,
		Grade1:  ov.Grade1,
		Grade0:  ov.Grade0,
		GradeR:  ov.GradeR,
		GradeMs: ov.GradeMs,
		GradeP:  ov.GradeP,
		GradeMp: ov.GradeMp,
	}

	overallQualityPct := 0.0
	if ov.TotalEvaluated > 0 {
		overallQualityPct = math.Round((float64(ov.QualityCount)/float64(ov.TotalEvaluated))*1000) / 10
	}
	overallAvgGPA := 0.0
	if ov.NumericCount > 0 {
		overallAvgGPA = math.Round((ov.GPASum/float64(ov.NumericCount))*100) / 100
	}

	// Department Stats via SQL GROUP BY
	type deptRow struct {
		Department    string  `gorm:"column:department"`
		CourseCount   int     `gorm:"column:course_count"`
		EnrolledCount int     `gorm:"column:enrolled_count"`
		Evaluated     int     `gorm:"column:evaluated"`
		Quality       int     `gorm:"column:quality"`
		Failures      int     `gorm:"column:failures"`
		NumericCount  int     `gorm:"column:numeric_count"`
		GPASum        float64 `gorm:"column:gpa_sum"`
	}
	deptJoinConds := []string{"ce.course_id = c.id", "ce.status = 'ENROLLED'"}
	deptWhereParts := []string{"c.term_id = ?"}
	deptArgs := []interface{}{}
	if gradeQuery != "" && gradeQuery != "ALL" {
		deptJoinConds = append(deptJoinConds, "ce.room_id LIKE ?")
		deptArgs = append(deptArgs, gradeQuery+".%")
	}
	if targetTerm.IsActive {
		deptJoinConds = append(deptJoinConds, "EXISTS (SELECT 1 FROM students s WHERE s.id = ce.student_id AND UPPER(TRIM(s.status)) = 'ACTIVE')")
	}
	deptArgs = append(deptArgs, targetTerm.ID)
	if deptQuery != "" && deptQuery != "ALL" {
		deptWhereParts = append(deptWhereParts, "c.department = ?")
		deptArgs = append(deptArgs, deptQuery)
	}
	deptJoinSQL := strings.Join(deptJoinConds, " AND ")
	deptWhereSQL := strings.Join(deptWhereParts, " AND ")

	deptSQL := fmt.Sprintf(`
		SELECT
			c.department AS department,
			COUNT(DISTINCT c.id) AS course_count,
			COUNT(ce.id) AS enrolled_count,
			COUNT(*) FILTER (WHERE %[1]s) AS evaluated,
			COUNT(*) FILTER (WHERE %[1]s AND (TRIM(se.special_grade) = 'ผ' OR (COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('3','3.5','4')))) AS quality,
			COUNT(*) FILTER (WHERE %[1]s AND (TRIM(se.special_grade) IN ('มส','ร','มผ') OR (COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '0'))) AS failures,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('0','1','1.5','2','2.5','3','3.5','4')) AS numeric_count,
			COALESCE(SUM(CASE WHEN %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('0','1','1.5','2','2.5','3','3.5','4') THEN TRIM(se.grade)::double precision ELSE 0 END), 0) AS gpa_sum
		FROM courses c
		LEFT JOIN course_enrollments ce ON %s
		LEFT JOIN student_evaluations se ON se.enrollment_id = ce.id
		WHERE %s
		GROUP BY c.department
		ORDER BY c.department ASC
	`, evalCond, deptJoinSQL, deptWhereSQL)

	var deptRows []deptRow
	if err := database.DB.Raw(deptSQL, deptArgs...).Scan(&deptRows).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถสรุปผลสัมฤทธิ์รายกลุ่มสาระฯ ได้", err)
	}
	deptStats := make([]DepartmentPerformanceDTO, 0, len(deptRows))
	for _, d := range deptRows {
		qualityPct := 0.0
		if d.Evaluated > 0 {
			qualityPct = math.Round((float64(d.Quality)/float64(d.Evaluated))*1000) / 10
		}
		avgGPA := 0.0
		if d.NumericCount > 0 {
			avgGPA = math.Round((d.GPASum/float64(d.NumericCount))*100) / 100
		}
		deptStats = append(deptStats, DepartmentPerformanceDTO{
			Department:        d.Department,
			CourseCount:       d.CourseCount,
			EnrolledCount:     d.EnrolledCount,
			EvaluatedCount:    d.Evaluated,
			QualityCount:      d.Quality,
			QualityPercentage: qualityPct,
			AverageGPA:        avgGPA,
			FailureCount:      d.Failures,
		})
	}

	// Grade Level Stats via SQL GROUP BY
	type gradeRow struct {
		GradeLevel    int     `gorm:"column:grade_level"`
		CourseCount   int     `gorm:"column:course_count"`
		EnrolledCount int     `gorm:"column:enrolled_count"`
		Evaluated     int     `gorm:"column:evaluated"`
		Quality       int     `gorm:"column:quality"`
		Failures      int     `gorm:"column:failures"`
		NumericCount  int     `gorm:"column:numeric_count"`
		GPASum        float64 `gorm:"column:gpa_sum"`
	}
	gradeSQL := fmt.Sprintf(`
		SELECT
			SPLIT_PART(ce.room_id, '.', 1)::int AS grade_level,
			COUNT(DISTINCT ce.course_id) AS course_count,
			COUNT(ce.id) AS enrolled_count,
			COUNT(*) FILTER (WHERE %[1]s) AS evaluated,
			COUNT(*) FILTER (WHERE %[1]s AND (TRIM(se.special_grade) = 'ผ' OR (COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('3','3.5','4')))) AS quality,
			COUNT(*) FILTER (WHERE %[1]s AND (TRIM(se.special_grade) IN ('มส','ร','มผ') OR (COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) = '0'))) AS failures,
			COUNT(*) FILTER (WHERE %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('0','1','1.5','2','2.5','3','3.5','4')) AS numeric_count,
			COALESCE(SUM(CASE WHEN %[1]s AND COALESCE(TRIM(se.special_grade), '') = '' AND TRIM(se.grade) IN ('0','1','1.5','2','2.5','3','3.5','4') THEN TRIM(se.grade)::double precision ELSE 0 END), 0) AS gpa_sum
		FROM course_enrollments ce
		JOIN courses c ON c.id = ce.course_id
		JOIN students s ON s.id = ce.student_id
		LEFT JOIN student_evaluations se ON se.enrollment_id = ce.id
		WHERE %s AND SPLIT_PART(ce.room_id, '.', 1) IN ('4', '5', '6')
		GROUP BY SPLIT_PART(ce.room_id, '.', 1)::int
	`, evalCond, whereSQL)

	var gradeRows []gradeRow
	if err := database.DB.Raw(gradeSQL, args...).Scan(&gradeRows).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถสรุปผลสัมฤทธิ์รายระดับชั้นได้", err)
	}
	gradeMap := make(map[int]gradeRow, 3)
	for _, g := range gradeRows {
		gradeMap[g.GradeLevel] = g
	}
	gradeLevelStats := make([]GradeLevelPerformanceDTO, 0, 3)
	for g := 4; g <= 6; g++ {
		gl := gradeMap[g]
		qualityPct := 0.0
		if gl.Evaluated > 0 {
			qualityPct = math.Round((float64(gl.Quality)/float64(gl.Evaluated))*1000) / 10
		}
		avgGPA := 0.0
		if gl.NumericCount > 0 {
			avgGPA = math.Round((gl.GPASum/float64(gl.NumericCount))*100) / 100
		}
		gradeLevelStats = append(gradeLevelStats, GradeLevelPerformanceDTO{
			GradeLevel:        g,
			CourseCount:       gl.CourseCount,
			EnrolledCount:     gl.EnrolledCount,
			EvaluatedCount:    gl.Evaluated,
			QualityCount:      gl.Quality,
			QualityPercentage: qualityPct,
			AverageGPA:        avgGPA,
			FailureCount:      gl.Failures,
		})
	}

	return c.JSON(AcademicPerformanceResponse{
		TermID:            targetTerm.ID,
		Year:              targetTerm.Year,
		Semester:          targetTerm.Semester,
		TotalCourses:      int(totalCourses),
		TotalEnrolled:     ov.TotalEnrolled,
		TotalEvaluated:    ov.TotalEvaluated,
		QualityGradeCount: ov.QualityCount,
		QualityPercentage: overallQualityPct,
		AverageGPA:        overallAvgGPA,
		TotalFailureCount: ov.FailureCount,
		Distribution:      dist,
		DepartmentStats:   deptStats,
		GradeLevelStats:   gradeLevelStats,
	})
}

// AtRiskStudentItemDTO represents an at-risk student in a specific course
type AtRiskStudentItemDTO struct {
	EnrollmentID   uuid.UUID `json:"enrollmentId"`
	StudentID      uuid.UUID `json:"studentId"`
	StudentCode    string    `json:"studentCode"`
	Prefix         string    `json:"prefix"`
	FirstName      string    `json:"firstName"`
	LastName       string    `json:"lastName"`
	RoomID         string    `json:"roomId"`
	SeatNo         int       `json:"seatNo"`
	CourseID       uuid.UUID `json:"courseId"`
	CourseCode     string    `json:"courseCode"`
	CourseName     string    `json:"courseName"`
	Department     string    `json:"department"`
	Credits        float64   `json:"credits"`
	PrimaryTeacher string    `json:"primaryTeacher"`
	Grade          string    `json:"grade"`
	SpecialGrade   string    `json:"specialGrade"`
	TotalScore     float64   `json:"totalScore"`
	AttendancePct  float64   `json:"attendancePct"`
	RiskCategory   string    `json:"riskCategory"` // "GRADE_0", "MS", "R", "MP", "LOW_ATTENDANCE"
}

// AcademicAtRiskResponse holds at-risk summary and student list
type AcademicAtRiskResponse struct {
	TermID             uuid.UUID              `json:"termId"`
	Year               int                    `json:"year"`
	Semester           int                    `json:"semester"`
	TotalAtRiskRecords int                    `json:"totalAtRiskRecords"`
	CountGrade0        int                    `json:"countGrade0"`
	CountGradeR        int                    `json:"countGradeR"`
	CountGradeMs       int                    `json:"countGradeMs"`
	CountGradeMp       int                    `json:"countGradeMp"`
	CountLowAttendance int                    `json:"countLowAttendance"`
	Students           []AtRiskStudentItemDTO `json:"students"`
}

// GetAcademicAtRiskReport returns list and stats of at-risk students (ติด 0, ร, มส, มผ หรือเวลาเรียนต่ำ)
func GetAcademicAtRiskReport(c *fiber.Ctx) error {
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
	roomQuery := c.Query("roomId")       // e.g. "4.1"
	riskType := c.Query("riskType")     // "ALL", "0", "R", "MS", "MP", "LOW_ATTENDANCE"
	search := strings.ToLower(strings.TrimSpace(c.Query("search")))

	var targetTerm models.AcademicTerm
	if termIDQuery != "" {
		if termUUID, err := uuid.Parse(termIDQuery); err == nil {
			database.DB.Where("id = ?", termUUID).First(&targetTerm)
		}
	}
	if targetTerm.ID == uuid.Nil {
		database.DB.Where("is_active = ?", true).First(&targetTerm)
	}

	// SQL-based aggregation + pagination for At-Risk students
	page := c.QueryInt("page", 1)
	if page < 1 {
		page = 1
	}
	limit := c.QueryInt("limit", 200)
	if limit <= 0 {
		limit = 200
	} else if limit > 1000 {
		limit = 1000
	}
	offset := (page - 1) * limit

	baseWhere := []string{
		"c.term_id = ?",
		"ce.status = 'ENROLLED'",
		"(se.total_score > 0 OR COALESCE(TRIM(se.special_grade), '') <> '' OR se.attendance_percentage < 80.0 OR EXISTS (SELECT 1 FROM student_scores ss WHERE ss.enrollment_id = ce.id))",
		"(TRIM(se.grade) = '0' OR TRIM(se.special_grade) IN ('ร','มส','มผ') OR se.attendance_percentage < 80.0)",
	}
	if targetTerm.IsActive {
		baseWhere = append(baseWhere, "UPPER(TRIM(s.status)) = 'ACTIVE'")
	}
	baseArgs := []interface{}{targetTerm.ID}
	if deptQuery != "" && deptQuery != "ALL" {
		baseWhere = append(baseWhere, "c.department = ?")
		baseArgs = append(baseArgs, deptQuery)
	}
	if roomQuery != "" && roomQuery != "ALL" {
		baseWhere = append(baseWhere, "ce.room_id = ?")
		baseArgs = append(baseArgs, roomQuery)
	} else if gradeQuery != "" && gradeQuery != "ALL" {
		baseWhere = append(baseWhere, "ce.room_id LIKE ?")
		baseArgs = append(baseArgs, gradeQuery+".%")
	}
	if search != "" {
		searchPattern := "%" + escapeLikeWildcards(search) + "%"
		baseWhere = append(baseWhere, "(s.student_code ILIKE ? OR s.first_name ILIKE ? OR s.last_name ILIKE ? OR ce.room_id ILIKE ? OR c.course_code ILIKE ?)")
		baseArgs = append(baseArgs, searchPattern, searchPattern, searchPattern, searchPattern, searchPattern)
	}
	baseWhereSQL := strings.Join(baseWhere, " AND ")

	type riskCounts struct {
		Count0      int `gorm:"column:count_0"`
		CountR      int `gorm:"column:count_r"`
		CountMs     int `gorm:"column:count_ms"`
		CountMp     int `gorm:"column:count_mp"`
		CountLowAtt int `gorm:"column:count_low_att"`
	}
	countSQL := fmt.Sprintf(`
		SELECT
			COUNT(*) FILTER (WHERE TRIM(se.grade) = '0' AND COALESCE(TRIM(se.special_grade), '') NOT IN ('ร','มส','มผ')) AS count_0,
			COUNT(*) FILTER (WHERE TRIM(se.special_grade) = 'ร') AS count_r,
			COUNT(*) FILTER (WHERE TRIM(se.special_grade) = 'มส') AS count_ms,
			COUNT(*) FILTER (WHERE TRIM(se.special_grade) = 'มผ') AS count_mp,
			COUNT(*) FILTER (WHERE se.attendance_percentage < 80.0) AS count_low_att
		FROM course_enrollments ce
		JOIN courses c ON c.id = ce.course_id
		JOIN students s ON s.id = ce.student_id
		JOIN student_evaluations se ON se.enrollment_id = ce.id
		WHERE %s
	`, baseWhereSQL)

	var counts riskCounts
	if err := database.DB.Raw(countSQL, baseArgs...).Scan(&counts).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถสรุปข้อมูลนักเรียนเฝ้าระวังได้", err)
	}

	filteredWhere := append([]string{}, baseWhere...)
	filteredArgs := append([]interface{}{}, baseArgs...)
	switch riskType {
	case "0", "GRADE_0":
		filteredWhere = append(filteredWhere, "TRIM(se.grade) = '0' AND COALESCE(TRIM(se.special_grade), '') NOT IN ('ร','มส','มผ')")
	case "R":
		filteredWhere = append(filteredWhere, "TRIM(se.special_grade) = 'ร'")
	case "MS":
		filteredWhere = append(filteredWhere, "TRIM(se.special_grade) = 'มส'")
	case "MP":
		filteredWhere = append(filteredWhere, "TRIM(se.special_grade) = 'มผ'")
	case "LOW_ATTENDANCE":
		filteredWhere = append(filteredWhere, "se.attendance_percentage < 80.0")
	}
	filteredWhereSQL := strings.Join(filteredWhere, " AND ")

	var totalMatching int
	totalSQL := fmt.Sprintf(`
		SELECT COUNT(*)
		FROM course_enrollments ce
		JOIN courses c ON c.id = ce.course_id
		JOIN students s ON s.id = ce.student_id
		JOIN student_evaluations se ON se.enrollment_id = ce.id
		WHERE %s
	`, filteredWhereSQL)
	if err := database.DB.Raw(totalSQL, filteredArgs...).Scan(&totalMatching).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถนับจำนวนนักเรียนเฝ้าระวังได้", err)
	}

	listSQL := fmt.Sprintf(`
		SELECT
			ce.id AS enrollment_id,
			s.id AS student_id,
			s.student_code,
			s.prefix,
			s.first_name,
			s.last_name,
			ce.room_id,
			ce.seat_no,
			c.id AS course_id,
			c.course_code,
			c.course_name,
			c.department,
			c.credits,
			COALESCE((
				SELECT u.name
				FROM course_teachers ct
				JOIN "user" u ON u.id = ct.user_id
				WHERE ct.course_id = c.id
				ORDER BY ct.is_primary DESC, ct.created_at ASC
				LIMIT 1
			), '') AS primary_teacher,
			TRIM(se.grade) AS grade,
			TRIM(se.special_grade) AS special_grade,
			se.total_score,
			se.attendance_percentage AS attendance_pct,
			CASE
				WHEN TRIM(se.special_grade) = 'มส' THEN 'MS'
				WHEN TRIM(se.special_grade) = 'ร' THEN 'R'
				WHEN TRIM(se.special_grade) = 'มผ' THEN 'MP'
				WHEN TRIM(se.grade) = '0' THEN 'GRADE_0'
				ELSE 'LOW_ATTENDANCE'
			END AS risk_category
		FROM course_enrollments ce
		JOIN courses c ON c.id = ce.course_id
		JOIN students s ON s.id = ce.student_id
		JOIN student_evaluations se ON se.enrollment_id = ce.id
		WHERE %s
		ORDER BY SPLIT_PART(ce.room_id, '.', 1)::int ASC, SPLIT_PART(ce.room_id, '.', 2)::int ASC, ce.seat_no ASC, c.course_code ASC
		LIMIT ? OFFSET ?
	`, filteredWhereSQL)

	listArgs := append(filteredArgs, limit, offset)
	atRiskList := make([]AtRiskStudentItemDTO, 0)
	if err := database.DB.Raw(listSQL, listArgs...).Scan(&atRiskList).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดรายชื่อนักเรียนเฝ้าระวังได้", err)
	}

	return c.JSON(AcademicAtRiskResponse{
		TermID:             targetTerm.ID,
		Year:               targetTerm.Year,
		Semester:           targetTerm.Semester,
		TotalAtRiskRecords: totalMatching,
		CountGrade0:        counts.Count0,
		CountGradeR:        counts.CountR,
		CountGradeMs:       counts.CountMs,
		CountGradeMp:       counts.CountMp,
		CountLowAttendance: counts.CountLowAtt,
		Students:           atRiskList,
	})
}

// TeacherCourseComplianceDTO represents verification status of a course
type TeacherCourseComplianceDTO struct {
	CourseID         uuid.UUID `json:"courseId"`
	CourseCode       string    `json:"courseCode"`
	CourseName       string    `json:"courseName"`
	Department       string    `json:"department"`
	PrimaryTeacher   string    `json:"primaryTeacher"`
	Teachers         []string  `json:"teachers"`
	Rooms            []string  `json:"rooms"`
	Round1Submitted  bool      `json:"round1Submitted"`
	Round1Approved   bool      `json:"round1Approved"`
	Round2Submitted  bool      `json:"round2Submitted"`
	Round2Approved   bool      `json:"round2Approved"`
	Round3Submitted  bool      `json:"round3Submitted"`
	Round3Approved   bool      `json:"round3Approved"`
	SGSTransferred   bool      `json:"sgsTransferred"`
	HasDescription   bool      `json:"hasDescription"`
	HasStructure     bool      `json:"hasStructure"`
	HasAttendance    bool      `json:"hasAttendance"`
	HasSGS           bool      `json:"hasSGS"`
	IsPP5Complete    bool      `json:"isPP5Complete"`
}

// DepartmentComplianceDTO holds submission stats for a department
type DepartmentComplianceDTO struct {
	Department       string  `json:"department"`
	TotalCourses     int     `json:"totalCourses"`
	Round1Submitted  int     `json:"round1Submitted"`
	Round2Submitted  int     `json:"round2Submitted"`
	Round3Submitted  int     `json:"round3Submitted"`
	SGSTransferred   int     `json:"sgsTransferred"`
	SubmissionRate   float64 `json:"submissionRate"` // % of round 3 submitted
	PP5Completed     int     `json:"pp5Completed"`
}

// AcademicComplianceResponse holds teacher submission and PP5 completeness stats
type AcademicComplianceResponse struct {
	TermID             uuid.UUID                     `json:"termId"`
	Year               int                           `json:"year"`
	Semester           int                           `json:"semester"`
	TotalCourses       int                           `json:"totalCourses"`
	TotalSubmittedR1   int                           `json:"totalSubmittedR1"`
	TotalSubmittedR2   int                           `json:"totalSubmittedR2"`
	TotalSubmittedR3   int                           `json:"totalSubmittedR3"`
	TotalSGSTransferred int                          `json:"totalSGSTransferred"`
	OverallSubmitRate  float64                       `json:"overallSubmitRate"`
	DepartmentStats    []DepartmentComplianceDTO     `json:"departmentStats"`
	Courses            []TeacherCourseComplianceDTO  `json:"courses"`
}

// GetAcademicComplianceReport evaluates teacher submission progress and PP5 attachment status
func GetAcademicComplianceReport(c *fiber.Ctx) error {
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
	roundQuery := c.Query("round") // "1", "2", "3", "ALL"
	pendingOnly := c.Query("pendingOnly") == "true"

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
		Where("term_id = ?", targetTerm.ID).
		Preload("Teachers.User").
		Preload("Verifications", func(db *gorm.DB) *gorm.DB {
			return db.Order("round asc")
		})

	if deptQuery != "" && deptQuery != "ALL" {
		query = query.Where("department = ?", deptQuery)
	}

	var courses []models.Course
	if err := query.Order("course_code asc").Find(&courses).Error; err != nil {
		return internalError(c, 500, "ไม่สามารถโหลดข้อมูลรายวิชาได้", err)
	}

	// Batch load rooms for all courses in one query (eliminates N+1)
	compCourseIDs := make([]uuid.UUID, len(courses))
	for i, crs := range courses {
		compCourseIDs[i] = crs.ID
	}
	compRoomsMap := make(map[uuid.UUID][]string, len(courses))
	if len(compCourseIDs) > 0 {
		type roomRow struct {
			CourseID uuid.UUID
			RoomID   string
		}
		var roomRows []roomRow
		if err := database.DB.Model(&models.CourseEnrollment{}).
			Select("course_id, room_id").
			Where("course_id IN ?", compCourseIDs).
			Group("course_id, room_id").
			Scan(&roomRows).Error; err != nil {
			log.Printf("[WARN] GetAcademicComplianceReport room query failed: %v", err)
		}
		for _, r := range roomRows {
			compRoomsMap[r.CourseID] = append(compRoomsMap[r.CourseID], r.RoomID)
		}
		for courseID, rList := range compRoomsMap {
			sortRoomIDs(rList)
			compRoomsMap[courseID] = rList
		}
	}

	type deptTracker struct {
		totalCourses int
		r1           int
		r2           int
		r3           int
		sgs          int
		pp5          int
	}
	deptMap := make(map[string]*deptTracker)

	totalR1 := 0
	totalR2 := 0
	totalR3 := 0
	totalSGS := 0

	complianceList := make([]TeacherCourseComplianceDTO, 0, len(courses))
	batchEnsureVerificationsExist(courses)

	for _, crs := range courses {
		if len(crs.Verifications) < 3 {
			database.DB.Where("course_id = ?", crs.ID).Order("round asc").Find(&crs.Verifications)
		}

		if _, ok := deptMap[crs.Department]; !ok {
			deptMap[crs.Department] = &deptTracker{}
		}
		deptMap[crs.Department].totalCourses++

		rooms := resolveCourseRooms(compRoomsMap[crs.ID], crs.TargetRooms)

		primaryTeacher := ""
		teacherNames := []string{}
		for _, t := range crs.Teachers {
			if t.User.Name != "" {
				teacherNames = append(teacherNames, t.User.Name)
				if t.IsPrimary && primaryTeacher == "" {
					primaryTeacher = t.User.Name
				}
			}
		}
		if primaryTeacher == "" && len(teacherNames) > 0 {
			primaryTeacher = teacherNames[0]
		}

		r1Sub, r1App := false, false
		r2Sub, r2App := false, false
		r3Sub, r3App := false, false
		sgs := false

		for _, v := range crs.Verifications {
			switch v.Round {
			case 1:
				r1Sub = v.TeacherSubmitted
				r1App = strings.EqualFold(v.AcademicStatus, "APPROVED")
			case 2:
				r2Sub = v.TeacherSubmitted
				r2App = strings.EqualFold(v.AcademicStatus, "APPROVED")
			case 3:
				r3Sub = v.TeacherSubmitted
				r3App = strings.EqualFold(v.AcademicStatus, "APPROVED")
				sgs = v.SGSTransferred
			}
		}

		if r1Sub {
			totalR1++
			deptMap[crs.Department].r1++
		}
		if r2Sub {
			totalR2++
			deptMap[crs.Department].r2++
		}
		if r3Sub {
			totalR3++
			deptMap[crs.Department].r3++
		}
		if sgs {
			totalSGS++
			deptMap[crs.Department].sgs++
		}

		hasDesc := crs.DescriptionFilePath != "" || (crs.DescriptionFiles != "" && crs.DescriptionFiles != "[]")
		hasStruct := crs.StructureFilePath != "" || (crs.StructureFiles != "" && crs.StructureFiles != "[]")
		hasAtt := crs.AttendanceFiles != "" && crs.AttendanceFiles != "[]"
		hasSgsFile := crs.SGSFiles != "" && crs.SGSFiles != "[]"
		isPP5Complete := hasDesc && hasStruct

		if isPP5Complete {
			deptMap[crs.Department].pp5++
		}

		// Filter for pendingOnly if requested
		if pendingOnly {
			if roundQuery == "1" && r1Sub {
				continue
			} else if roundQuery == "2" && r2Sub {
				continue
			} else if roundQuery == "3" && r3Sub {
				continue
			} else if (roundQuery == "" || roundQuery == "ALL") && (r1Sub && r2Sub && r3Sub) {
				continue
			}
		}

		complianceList = append(complianceList, TeacherCourseComplianceDTO{
			CourseID:        crs.ID,
			CourseCode:      crs.CourseCode,
			CourseName:      crs.CourseName,
			Department:      crs.Department,
			PrimaryTeacher:  primaryTeacher,
			Teachers:        teacherNames,
			Rooms:           rooms,
			Round1Submitted: r1Sub,
			Round1Approved:  r1App,
			Round2Submitted: r2Sub,
			Round2Approved:  r2App,
			Round3Submitted: r3Sub,
			Round3Approved:  r3App,
			SGSTransferred:  sgs,
			HasDescription:  hasDesc,
			HasStructure:    hasStruct,
			HasAttendance:   hasAtt,
			HasSGS:          hasSgsFile,
			IsPP5Complete:   isPP5Complete,
		})
	}

	deptStats := make([]DepartmentComplianceDTO, 0, len(deptMap))
	for deptName, t := range deptMap {
		rate := 0.0
		if t.totalCourses > 0 {
			rate = math.Round((float64(t.r3)/float64(t.totalCourses))*1000) / 10
		}
		deptStats = append(deptStats, DepartmentComplianceDTO{
			Department:      deptName,
			TotalCourses:    t.totalCourses,
			Round1Submitted: t.r1,
			Round2Submitted: t.r2,
			Round3Submitted: t.r3,
			SGSTransferred:  t.sgs,
			SubmissionRate:  rate,
			PP5Completed:    t.pp5,
		})
	}
	sort.Slice(deptStats, func(i, j int) bool {
		return deptStats[i].Department < deptStats[j].Department
	})

	overallRate := 0.0
	if len(courses) > 0 {
		overallRate = math.Round((float64(totalR3)/float64(len(courses)))*1000) / 10
	}

	return c.JSON(AcademicComplianceResponse{
		TermID:              targetTerm.ID,
		Year:                targetTerm.Year,
		Semester:            targetTerm.Semester,
		TotalCourses:        len(courses),
		TotalSubmittedR1:    totalR1,
		TotalSubmittedR2:    totalR2,
		TotalSubmittedR3:    totalR3,
		TotalSGSTransferred: totalSGS,
		OverallSubmitRate:   overallRate,
		DepartmentStats:     deptStats,
		Courses:             complianceList,
	})
}
