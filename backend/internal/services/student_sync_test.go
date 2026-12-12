package services

import (
	"testing"

	"newtea-backend/internal/models"
)

func TestGenderRankFromPrefix(t *testing.T) {
	males := []string{"นาย", "ด.ช.", "เด็กชาย", "Mr.", "mr", "Master"}
	for _, p := range males {
		if got := GenderRankFromPrefix(p); got != 1 {
			t.Errorf("GenderRankFromPrefix(%q) = %d, want 1", p, got)
		}
	}

	females := []string{"นางสาว", "น.ส.", "ด.ญ.", "เด็กหญิง", "นาง", "Miss", "Ms.", "Mrs."}
	for _, p := range females {
		if got := GenderRankFromPrefix(p); got != 2 {
			t.Errorf("GenderRankFromPrefix(%q) = %d, want 2", p, got)
		}
	}

	if got := GenderRankFromPrefix(""); got != 3 {
		t.Errorf("GenderRankFromPrefix(\"\") = %d, want 3", got)
	}
}

func TestSortStudentsBySGS(t *testing.T) {
	students := []models.Student{
		{Prefix: "นางสาว", StudentCode: "35002", FirstName: "กัญญา"},
		{Prefix: "นาย", StudentCode: "35010", FirstName: "สมชาย"},
		{Prefix: "น.ส.", StudentCode: "35001", FirstName: "สุดา"},
		{Prefix: "ด.ช.", StudentCode: "999", FirstName: "ต้น"},
		{Prefix: "นาย", StudentCode: "35003", FirstName: "วิชัย"},
		{Prefix: "", StudentCode: "35000", FirstName: "ไม่ระบุ"},
	}

	SortStudentsBySGS(students)

	wantOrder := []string{"999", "35003", "35010", "35001", "35002", "35000"}
	for i, wantCode := range wantOrder {
		if students[i].StudentCode != wantCode {
			t.Fatalf("index %d: got studentCode %s (%s), want %s", i, students[i].StudentCode, students[i].Prefix, wantCode)
		}
	}
}

func TestDoesStudentMatchCourse(t *testing.T) {
	active := models.Student{
		RoomID:        "4.1",
		Status:        "ACTIVE",
		LanguageGroup: "ญี่ปุ่น",
		ElectiveGroup: "ฟุตบอล",
	}
	inactive := models.Student{
		RoomID: "4.1",
		Status: "TRANSFERRED",
	}

	allRoomsCourse := models.Course{
		TargetGroupType: "ALL_ROOMS",
		TargetRooms:     `["4.1","4.2"]`,
	}
	if !DoesStudentMatchCourse(active, allRoomsCourse) {
		t.Error("expected active student in 4.1 to match allRoomsCourse")
	}
	if DoesStudentMatchCourse(inactive, allRoomsCourse) {
		t.Error("expected inactive student not to match course")
	}

	otherRoomCourse := models.Course{
		TargetGroupType: "SPECIFIC_ROOMS",
		TargetRooms:     `["4.2","4.3"]`,
	}
	if DoesStudentMatchCourse(active, otherRoomCourse) {
		t.Error("expected student in 4.1 not to match course targeting 4.2,4.3")
	}

	langMatchCourse := models.Course{
		TargetGroupType: "LANGUAGE_GROUP",
		TargetRooms:     `["4.1"]`,
		TargetSubgroup:  "ญี่ปุ่น",
	}
	if !DoesStudentMatchCourse(active, langMatchCourse) {
		t.Error("expected Japanese language student to match language course")
	}

	langMismatchCourse := models.Course{
		TargetGroupType: "LANGUAGE_GROUP",
		TargetRooms:     `["4.1"]`,
		TargetSubgroup:  "จีน",
	}
	if DoesStudentMatchCourse(active, langMismatchCourse) {
		t.Error("expected Japanese language student not to match Chinese course")
	}

	electiveCourse := models.Course{
		TargetGroupType: "ELECTIVE_GROUP",
		TargetSubgroup:  "ฟุตบอล",
	}
	if !DoesStudentMatchCourse(active, electiveCourse) {
		t.Error("expected football elective student to match elective course")
	}
}

func TestIsStudentActiveAndEnrollmentStatus(t *testing.T) {
	if !IsStudentActive("ACTIVE") || !IsStudentActive(" active ") {
		t.Error("expected ACTIVE to be treated as active")
	}
	if IsStudentActive("TRANSFERRED") || IsStudentActive("RESIGNED") || IsStudentActive("SUSPENDED") || IsStudentActive("GRADUATED") {
		t.Error("expected non-ACTIVE statuses not to be treated as active")
	}

	cases := []struct {
		in   string
		want string
	}{
		{"ACTIVE", "ENROLLED"},
		{" active ", "ENROLLED"},
		{"TRANSFERRED", "TRANSFERRED"},
		{"resigned", "RESIGNED"},
		{"SUSPENDED", "SUSPENDED"},
		{"GRADUATED", "GRADUATED"},
		{"", "INACTIVE"},
	}
	for _, tc := range cases {
		if got := EnrollmentStatusForStudent(tc.in); got != tc.want {
			t.Errorf("EnrollmentStatusForStudent(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestPartitionActiveStudentsBeforeInactiveSGS(t *testing.T) {
	roomStudents := []models.Student{
		{Prefix: "นาย", StudentCode: "30001", Status: "TRANSFERRED"},
		{Prefix: "นางสาว", StudentCode: "30002", Status: "ACTIVE"},
		{Prefix: "นาย", StudentCode: "30005", Status: "ACTIVE"},
		{Prefix: "นางสาว", StudentCode: "30003", Status: "RESIGNED"},
	}

	var active, inactive []models.Student
	for _, s := range roomStudents {
		if IsStudentActive(s.Status) {
			active = append(active, s)
		} else {
			inactive = append(inactive, s)
		}
	}
	SortStudentsBySGS(active)
	SortStudentsBySGS(inactive)
	ordered := append(active, inactive...)

	wantCodes := []string{"30005", "30002", "30001", "30003"}
	for i, want := range wantCodes {
		if ordered[i].StudentCode != want {
			t.Fatalf("index %d: got %s, want %s", i, ordered[i].StudentCode, want)
		}
	}
}
