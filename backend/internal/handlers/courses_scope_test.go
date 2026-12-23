package handlers

import (
	"testing"

	"newtea-backend/internal/models"
)

func TestResolveCourseListScope(t *testing.T) {
	testCases := []struct {
		name     string
		user     *models.User
		expected string
	}{
		{"nil user", nil, "none"},
		{"SUPER_ADMIN sees school", &models.User{ID: "u1", Role: "SUPER_ADMIN"}, "school"},
		{"ADMIN sees school", &models.User{ID: "u2", Role: "ADMIN"}, "school"},
		{"ACADEMIC sees school", &models.User{ID: "u3", Role: "ACADEMIC"}, "school"},
		{"DEPT_HEAD with department sees department", &models.User{ID: "u4", Role: "DEPT_HEAD", Department: "กลุ่มสาระการเรียนรู้คณิตศาสตร์"}, "department"},
		{"DEPT_HEAD without department sees none", &models.User{ID: "u5", Role: "DEPT_HEAD", Department: ""}, "none"},
		{"DEPT_HEAD with whitespace department sees none", &models.User{ID: "u6", Role: "DEPT_HEAD", Department: "   "}, "none"},
		{"TEACHER sees none", &models.User{ID: "u7", Role: "TEACHER"}, "none"},
		{"ADVISOR sees none", &models.User{ID: "u8", Role: "ADVISOR"}, "none"},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			got := resolveCourseListScope(tc.user)
			if got != tc.expected {
				t.Fatalf("expected scope %q, got %q", tc.expected, got)
			}
		})
	}
}
