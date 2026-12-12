package handlers

import (
	"testing"
)

func TestValidRolesList(t *testing.T) {
	expected := []string{"SUPER_ADMIN", "ADMIN", "ACADEMIC", "DEPT_HEAD", "TEACHER", "ADVISOR"}
	if len(ValidRoles) != len(expected) {
		t.Fatalf("expected %d valid roles, got %d", len(expected), len(ValidRoles))
	}

	for i, r := range expected {
		if ValidRoles[i] != r {
			t.Errorf("expected role %s at index %d, got %s", r, i, ValidRoles[i])
		}
	}
}

func TestRoleValidationLogic(t *testing.T) {
	testRoles := []struct {
		role  string
		valid bool
	}{
		{"SUPER_ADMIN", true},
		{"ADMIN", true},
		{"ACADEMIC", true},
		{"DEPT_HEAD", true},
		{"TEACHER", true},
		{"ADVISOR", true},
		{"STUDENT", false},
		{"SUPERADMIN", false},
		{"", false},
	}

	for _, tc := range testRoles {
		isValid := false
		for _, r := range ValidRoles {
			if r == tc.role {
				isValid = true
				break
			}
		}
		if isValid != tc.valid {
			t.Errorf("role %s validity expected %v, got %v", tc.role, tc.valid, isValid)
		}
	}
}

func TestValidateProfileUpdate(t *testing.T) {
	name, dept, errMsg := validateProfileUpdate("  ครูทดสอบ  ", "  กลุ่มสาระการเรียนรู้คณิตศาสตร์ ")
	if errMsg != "" || name != "ครูทดสอบ" || dept != "กลุ่มสาระการเรียนรู้คณิตศาสตร์" {
		t.Fatalf("unexpected validation result: name=%q dept=%q err=%q", name, dept, errMsg)
	}

	if _, _, errMsg := validateProfileUpdate("   ", "วิทยาศาสตร์"); errMsg == "" {
		t.Error("expected error for blank name")
	}

	longName := make([]byte, 256)
	for i := range longName {
		longName[i] = 'a'
	}
	if _, _, errMsg := validateProfileUpdate(string(longName), ""); errMsg == "" {
		t.Error("expected error for name exceeding 255 characters")
	}
}

func TestValidateNewPasswordLength(t *testing.T) {
	if msg := validateNewPasswordLength("1234567"); msg == "" {
		t.Error("expected error for password shorter than 8 characters")
	}
	if msg := validateNewPasswordLength("StrongPass123"); msg != "" {
		t.Errorf("unexpected error for valid password: %s", msg)
	}
}
