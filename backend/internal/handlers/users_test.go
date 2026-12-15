package handlers

import (
	"testing"

	"newtea-backend/internal/models"

	"github.com/gofiber/fiber/v2"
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

func TestCanManageTargetUser(t *testing.T) {
	superAdmin := &models.User{ID: "sa-1", Role: "SUPER_ADMIN"}
	admin := &models.User{ID: "ad-1", Role: "ADMIN"}

	tests := []struct {
		name          string
		actor         *models.User
		targetRole    string
		requestedRole string
		wantStatus    int
	}{
		{"SUPER_ADMIN manages SUPER_ADMIN", superAdmin, "SUPER_ADMIN", "ADMIN", 0},
		{"SUPER_ADMIN promotes to SUPER_ADMIN", superAdmin, "TEACHER", "SUPER_ADMIN", 0},
		{"ADMIN manages TEACHER", admin, "TEACHER", "DEPT_HEAD", 0},
		{"ADMIN creates ADMIN", admin, "", "ADMIN", 0},
		{"ADMIN blocked from editing SUPER_ADMIN", admin, "SUPER_ADMIN", "TEACHER", fiber.StatusForbidden},
		{"ADMIN blocked from deleting/resetting SUPER_ADMIN", admin, "SUPER_ADMIN", "", fiber.StatusForbidden},
		{"ADMIN blocked from creating SUPER_ADMIN", admin, "", "SUPER_ADMIN", fiber.StatusForbidden},
		{"ADMIN blocked from promoting to SUPER_ADMIN", admin, "TEACHER", "SUPER_ADMIN", fiber.StatusForbidden},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			fe := canManageTargetUser(tc.actor, tc.targetRole, tc.requestedRole)
			if tc.wantStatus == 0 && fe != nil {
				t.Fatalf("expected nil error, got %d (%s)", fe.Code, fe.Message)
			}
			if tc.wantStatus != 0 {
				if fe == nil {
					t.Fatalf("expected error status %d, got nil", tc.wantStatus)
				}
				if fe.Code != tc.wantStatus {
					t.Fatalf("expected status %d, got %d", tc.wantStatus, fe.Code)
				}
			}
		})
	}
}
