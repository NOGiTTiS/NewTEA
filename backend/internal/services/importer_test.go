package services

import (
	"strings"
	"testing"

	"newtea-backend/internal/models"
)

func TestParseAndImportUsers_EmptyFile(t *testing.T) {
	_, err := ParseAndImportUsers(strings.NewReader(""), "users.csv")
	if err == nil {
		t.Fatal("expected error for empty file, got nil")
	}
}

func TestMapHeaderIndicesAndGetColumnValue_WithUTF8BOM(t *testing.T) {
	// Simulate UTF-8 BOM prefix on first header from official CSV template
	headers := []string{"\uFEFFชื่อ-สกุล", "อีเมล", "กลุ่มสาระการเรียนรู้", "สิทธิ์", "รหัสผ่าน"}
	m := mapHeaderIndices(headers)

	row := []string{"ครูสมชาย", "somchai@tn.ac.th", "วิทยาศาสตร์", "TEACHER", "12345678"}

	name := getColumnValue(row, m, "name", "ชื่อ-สกุล", "ชื่อ")
	if name != "ครูสมชาย" {
		t.Errorf("expected ครูสมชาย even with BOM, got %q", name)
	}

	email := getColumnValue(row, m, "email", "อีเมล")
	if email != "somchai@tn.ac.th" {
		t.Errorf("expected somchai@tn.ac.th, got %s", email)
	}

	dept := getColumnValue(row, m, "department", "กลุ่มสาระการเรียนรู้")
	if dept != "วิทยาศาสตร์" {
		t.Errorf("expected วิทยาศาสตร์, got %s", dept)
	}

	role := getColumnValue(row, m, "role", "สิทธิ์")
	if role != "TEACHER" {
		t.Errorf("expected TEACHER, got %s", role)
	}
}

func TestCleanRoomIDAndValidation(t *testing.T) {
	tests := []struct {
		raw   string
		clean string
		valid bool
	}{
		{"ม.4.1", "4.1", true},
		{"4/16", "4.16", true},
		{"6.2", "6.2", true},
		{"4-1", "4-1", false},
		{"abc", "abc", false},
		{"", "", false},
	}

	for _, tc := range tests {
		got := cleanRoomID(tc.raw)
		if got != tc.clean {
			t.Errorf("cleanRoomID(%q) = %q, want %q", tc.raw, got, tc.clean)
		}
		if validRoomPattern.MatchString(got) != tc.valid {
			t.Errorf("validRoomPattern(%q) = %v, want %v", got, validRoomPattern.MatchString(got), tc.valid)
		}
	}
}

func TestIsPlaceholderEmail(t *testing.T) {
	tests := []struct {
		email string
		want  bool
	}{
		{"teacher_a1b2c3d4@tn.ac.th", true},
		{"TEACHER_00FF1122@TN.AC.TH", true},
		{"teacher_somchai@tn.ac.th", false},
		{"somchai.j@tn.ac.th", false},
		{"", false},
	}
	for _, tc := range tests {
		if got := IsPlaceholderEmail(tc.email); got != tc.want {
			t.Errorf("IsPlaceholderEmail(%q) = %v, want %v", tc.email, got, tc.want)
		}
	}
}

func TestNormalizePersonName(t *testing.T) {
	tests := []struct {
		raw  string
		want string
	}{
		{"ครูสมชาย ใจดี", "สมชาย ใจดี"},
		{"  คุณครู  นายสมชาย   ใจดี  ", "สมชาย ใจดี"},
		{"นางสาวสมหญิง รักเรียน", "สมหญิง รักเรียน"},
		{"น.ส. สมหญิง\u00A0รักเรียน", "สมหญิง รักเรียน"},
		{"ดร.ว่าที่ ร.ต. วิชัย มานะ", "วิชัย มานะ"},
		{"ผศ.ดร. นารี สุขใจ", "นารี สุขใจ"},
		{"Mr. John Doe", "john doe"},
		{"ครู", "ครู"},
	}
	for _, tc := range tests {
		if got := NormalizePersonName(tc.raw); got != tc.want {
			t.Errorf("NormalizePersonName(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}
}

func TestExtractAdvisorIdentifier(t *testing.T) {
	tests := []struct {
		raw       string
		wantEmail string
		wantName  string
	}{
		{"somchai.j@tn.ac.th", "somchai.j@tn.ac.th", ""},
		{"ครูสมชาย ใจดี (Somchai.J@tn.ac.th)", "somchai.j@tn.ac.th", "ครูสมชาย ใจดี"},
		{"สมหญิง รักเรียน <somying@tn.ac.th>", "somying@tn.ac.th", "สมหญิง รักเรียน"},
		{"ครูวิชัย มานะ", "", "ครูวิชัย มานะ"},
		{"   ", "", ""},
	}
	for _, tc := range tests {
		email, name := ExtractAdvisorIdentifier(tc.raw)
		if email != tc.wantEmail || name != tc.wantName {
			t.Errorf("ExtractAdvisorIdentifier(%q) = (%q, %q), want (%q, %q)", tc.raw, email, name, tc.wantEmail, tc.wantName)
		}
	}
}

func TestDetectAdvisorColumns(t *testing.T) {
	// Legacy 6-column format
	roomCol, slots := detectAdvisorColumns([]string{"\uFEFFห้อง", "ชื่อครูที่ปรึกษาคนที่ 1", "ห้อง", "ชื่อครูที่ปรึกษาคนที่ 2", "ห้อง", "ชื่อครูที่ปรึกษาคนที่ 3"})
	if roomCol != 0 || len(slots) != 3 || slots[0].nameCol != 1 || slots[1].nameCol != 3 || slots[2].nameCol != 5 {
		t.Fatalf("unexpected legacy 6-col layout: roomCol=%d slots=%+v", roomCol, slots)
	}

	// Compact 4-column format
	roomCol2, slots2 := detectAdvisorColumns([]string{"ห้อง", "อีเมลหรือชื่อครูที่ปรึกษาคนที่ 1", "อีเมลหรือชื่อครูที่ปรึกษาคนที่ 2", "อีเมลหรือชื่อครูที่ปรึกษาคนที่ 3"})
	if roomCol2 != 0 || len(slots2) != 3 || slots2[0].nameCol != 1 || slots2[1].nameCol != 2 || slots2[2].nameCol != 3 {
		t.Fatalf("unexpected 4-col layout: roomCol=%d slots=%+v", roomCol2, slots2)
	}

	// Explicit email + name columns
	roomCol3, slots3 := detectAdvisorColumns([]string{"room", "advisor1_email", "advisor1_name", "advisor2_email", "advisor2_name"})
	if roomCol3 != 0 || len(slots3) != 2 || slots3[0].emailCol != 1 || slots3[0].nameCol != 2 || slots3[1].emailCol != 3 || slots3[1].nameCol != 4 {
		t.Fatalf("unexpected explicit email+name layout: roomCol=%d slots=%+v", roomCol3, slots3)
	}
}

func TestMatchExistingTeacher(t *testing.T) {
	users := []models.User{
		{ID: "u1", Name: "นายสมชาย ใจดี", Email: "somchai.j@tn.ac.th", Role: "TEACHER"},
		{ID: "u2", Name: "นางสาวสมหญิง รักเรียน", Email: "somying.r@tn.ac.th", Role: "TEACHER"},
		{ID: "u-ph", Name: "ครูสมชาย ใจดี", Email: "teacher_1234abcd@tn.ac.th", Role: "TEACHER"},
		{ID: "u3", Name: "นายกิตติ ทดสอบ", Email: "kitti.a@tn.ac.th", Role: "TEACHER"},
		{ID: "u4", Name: "นายกิตติ ทดสอบ", Email: "kitti.b@tn.ac.th", Role: "TEACHER"},
	}

	// 1. Exact email match
	u, method, reason := MatchExistingTeacher(users, "SOMCHAI.J@TN.AC.TH", "ชื่อใดก็ได้")
	if u == nil || u.ID != "u1" || method != "email" || reason != "" {
		t.Fatalf("expected email match u1, got u=%v method=%q reason=%q", u, method, reason)
	}

	// 2. Email miss must NOT guess by name
	u, _, reason = MatchExistingTeacher(users, "missing@tn.ac.th", "นายสมชาย ใจดี")
	if u != nil || reason == "" {
		t.Fatalf("expected email miss error, got u=%v reason=%q", u, reason)
	}

	// 3. Exact name match
	u, method, reason = MatchExistingTeacher(users, "", "นางสาวสมหญิง รักเรียน")
	if u == nil || u.ID != "u2" || method != "exact_name" || reason != "" {
		t.Fatalf("expected exact_name match u2, got u=%v method=%q reason=%q", u, method, reason)
	}

	// 4. Normalized name match prefers real user over legacy placeholder
	u, method, reason = MatchExistingTeacher(users, "", "สมชาย   ใจดี")
	if u == nil || u.ID != "u1" || method != "normalized_name" || reason != "" {
		t.Fatalf("expected normalized_name match u1 (preferring real user), got u=%v method=%q reason=%q", u, method, reason)
	}

	// 5. Ambiguous duplicate real users
	u, _, reason = MatchExistingTeacher(users, "", "ครูกิตติ ทดสอบ")
	if u != nil || !strings.Contains(reason, "ซ้ำกัน") {
		t.Fatalf("expected ambiguous error, got u=%v reason=%q", u, reason)
	}

	// 6. Unknown teacher
	u, _, reason = MatchExistingTeacher(users, "", "ครูไม่มีในระบบ")
	if u != nil || reason == "" {
		t.Fatalf("expected not-found error, got u=%v reason=%q", u, reason)
	}
}
