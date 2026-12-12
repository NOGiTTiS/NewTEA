package handlers

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"newtea-backend/internal/models"

	"github.com/google/uuid"
)

func TestGetPeriodRound(t *testing.T) {
	tests := []struct {
		periodType int
		expected   int
	}{
		{1, 1},
		{2, 2},
		{3, 3},
		{4, 3},
		{0, 1},
		{99, 1},
	}

	for _, tt := range tests {
		got := GetPeriodRound(tt.periodType)
		if got != tt.expected {
			t.Errorf("GetPeriodRound(%d) = %d; want %d", tt.periodType, got, tt.expected)
		}
	}
}

func TestVerificationStatusTransitions(t *testing.T) {
	courseID := uuid.New()
	ver := models.CourseVerification{
		ID:               uuid.New(),
		CourseID:         courseID,
		Round:            1,
		TeacherSubmitted: false,
		DeptHeadStatus:   "PENDING",
		AcademicStatus:   "PENDING",
	}

	// 1. Initially unsubmitted
	if ver.TeacherSubmitted {
		t.Errorf("Expected TeacherSubmitted to be false initially")
	}

	// 2. Teacher submits
	now := time.Now()
	ver.TeacherSubmitted = true
	ver.TeacherSubmittedAt = &now
	if !ver.TeacherSubmitted || ver.TeacherSubmittedAt == nil {
		t.Errorf("Teacher submit failed to record timestamp")
	}

	// 3. Dept Head approves
	ver.DeptHeadStatus = "APPROVED"
	ver.DeptHeadComment = "ครบถ้วนสมบูรณ์"
	if ver.DeptHeadStatus != "APPROVED" {
		t.Errorf("DeptHeadStatus should be APPROVED")
	}

	// 4. Academic approves
	ver.AcademicStatus = "APPROVED"
	if ver.AcademicStatus != "APPROVED" {
		t.Errorf("AcademicStatus should be APPROVED")
	}

	// 5. Revision scenario (Round 2)
	ver2 := models.CourseVerification{
		ID:               uuid.New(),
		CourseID:         courseID,
		Round:            2,
		TeacherSubmitted: true,
		DeptHeadStatus:   "REVISE",
		DeptHeadComment:  "คะแนนสอบกลางภาคเกินคะแนนเต็ม กรุณาตรวจสอบ",
	}

	// Revision unlocks teacher edit
	if ver2.DeptHeadStatus == "REVISE" {
		ver2.TeacherSubmitted = false // Unlocked
	}

	if ver2.TeacherSubmitted {
		t.Errorf("Expected TeacherSubmitted to be false after REVISE")
	}
}

func TestUnlockRequestTransitions(t *testing.T) {
	courseID := uuid.New()
	ver := models.CourseVerification{
		ID:               uuid.New(),
		CourseID:         courseID,
		Round:            3,
		TeacherSubmitted: true,
		DeptHeadStatus:   "APPROVED",
		AcademicStatus:   "APPROVED",
		SGSTransferred:   true,
		UnlockRequested:  false,
	}

	// 1. Teacher requests unlock with reason
	reason := "นักเรียนส่งงานย้อนหลังช่วงก่อนประกาศผลปลายภาค ต้องการปรับปรุงคะแนนเก็บ"
	reqTime := time.Now()
	ver.UnlockRequested = true
	ver.UnlockReason = reason
	ver.UnlockRequestedAt = &reqTime

	if !ver.UnlockRequested || ver.UnlockReason != reason || ver.UnlockRequestedAt == nil {
		t.Errorf("Unlock request not properly recorded")
	}

	// 2. Rejection scenario
	verCopy := ver
	verCopy.UnlockRequested = false // Rejected
	if verCopy.UnlockRequested {
		t.Errorf("Expected UnlockRequested to be false after rejection")
	}

	// 3. Approval scenario
	// When approved: TeacherSubmitted becomes false, DeptHeadStatus becomes REVISE (unlocked)
	approverName := "หัวหน้ากลุ่มสาระฯ / ฝ่ายวิชาการ"
	apprTime := time.Now()
	ver.TeacherSubmitted = false
	ver.DeptHeadStatus = "REVISE"
	ver.UnlockRequested = false
	ver.UnlockApprovedBy = approverName
	ver.UnlockApprovedAt = &apprTime

	if ver.TeacherSubmitted {
		t.Errorf("TeacherSubmitted should be false after unlock approval")
	}
	if ver.DeptHeadStatus != "REVISE" {
		t.Errorf("DeptHeadStatus should be REVISE after unlock approval")
	}
	if ver.UnlockRequested {
		t.Errorf("UnlockRequested should be cleared after approval")
	}
	if ver.UnlockApprovedBy != approverName || ver.UnlockApprovedAt == nil {
		t.Errorf("Unlock approver audit trail failed")
	}
}

func TestSortRoomIDs(t *testing.T) {
	rooms := []string{"6.16", "4.10", "4.2", "กิจกรรม", "4.1", "5.1"}
	sortRoomIDs(rooms)

	expected := []string{"4.1", "4.2", "4.10", "5.1", "6.16", "กิจกรรม"}
	for i, want := range expected {
		if rooms[i] != want {
			t.Fatalf("rooms[%d] = %q; want %q (full: %v)", i, rooms[i], want, rooms)
		}
	}

	// Empty and single-element slices must not panic
	sortRoomIDs(nil)
	sortRoomIDs([]string{})
	sortRoomIDs([]string{""})
}

func TestResolveCourseRooms(t *testing.T) {
	// Case 1: nil enrolledRooms & empty targetRooms -> non-nil empty slice that marshals to []
	emptyRooms := resolveCourseRooms(nil, "")
	if emptyRooms == nil || len(emptyRooms) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", emptyRooms)
	}
	b, err := json.Marshal(emptyRooms)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}
	if string(b) != "[]" {
		t.Fatalf("expected JSON [], got %s", string(b))
	}

	// Case 2: nil enrolledRooms & valid targetRoomsJSON -> deduplicates and sorts naturally
	fromTarget := resolveCourseRooms(nil, `["4.10", "4.2", "4.2", ""]`)
	if len(fromTarget) != 2 || fromTarget[0] != "4.2" || fromTarget[1] != "4.10" {
		t.Fatalf("expected [4.2 4.10], got %v", fromTarget)
	}

	// Case 3: non-empty enrolledRooms takes precedence over targetRoomsJSON
	fromEnrolled := resolveCourseRooms([]string{"5.10", "5.2"}, `["4.1"]`)
	if len(fromEnrolled) != 2 || fromEnrolled[0] != "5.2" || fromEnrolled[1] != "5.10" {
		t.Fatalf("expected [5.2 5.10], got %v", fromEnrolled)
	}
}

func TestAcademicOverviewCourseDTOJSONNonNullSlices(t *testing.T) {
	dto := AcademicOverviewCourseDTO{
		ID:            uuid.New(),
		CourseCode:    "ว31101",
		CourseName:    "วิทยาศาสตร์พื้นฐาน",
		Teachers:      []string{},
		Rooms:         resolveCourseRooms(nil, ""),
		Verifications: []models.CourseVerification{},
	}

	payload, err := json.Marshal(dto)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}
	raw := string(payload)
	if strings.Contains(raw, `"rooms":null`) {
		t.Fatalf("expected rooms not to be null in JSON: %s", raw)
	}
	if strings.Contains(raw, `"teachers":null`) {
		t.Fatalf("expected teachers not to be null in JSON: %s", raw)
	}
	if strings.Contains(raw, `"verifications":null`) {
		t.Fatalf("expected verifications not to be null in JSON: %s", raw)
	}
}
