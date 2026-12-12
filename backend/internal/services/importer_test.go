package services

import (
	"strings"
	"testing"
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
