package handlers

import (
	"testing"

	"newtea-backend/internal/models"
)

func TestCanManageCourseTeachers(t *testing.T) {
	course := models.Course{
		CreatedByID: "owner-1",
		Teachers: []models.CourseTeacher{
			{UserID: "primary-1", IsPrimary: true},
			{UserID: "co-1", IsPrimary: false},
		},
	}

	testCases := []struct {
		name     string
		user     *models.User
		expected bool
	}{
		{"nil user", nil, false},
		{"SUPER_ADMIN", &models.User{ID: "sa-1", Role: "SUPER_ADMIN"}, true},
		{"ADMIN", &models.User{ID: "admin-1", Role: "ADMIN"}, true},
		{"ACADEMIC", &models.User{ID: "acad-1", Role: "ACADEMIC"}, true},
		{"course creator TEACHER", &models.User{ID: "owner-1", Role: "TEACHER"}, true},
		{"primary teacher in CourseTeachers", &models.User{ID: "primary-1", Role: "TEACHER"}, true},
		{"non-primary co-teacher", &models.User{ID: "co-1", Role: "TEACHER"}, false},
		{"unrelated TEACHER", &models.User{ID: "other-1", Role: "TEACHER"}, false},
		{"unrelated DEPT_HEAD", &models.User{ID: "dh-1", Role: "DEPT_HEAD"}, false},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			got := canManageCourseTeachers(tc.user, course)
			if got != tc.expected {
				t.Fatalf("expected %v, got %v", tc.expected, got)
			}
		})
	}
}

func TestBuildCoTeacherCandidates(t *testing.T) {
	t.Run("empty input returns non-nil empty slice", func(t *testing.T) {
		got := buildCoTeacherCandidates(nil, "กลุ่มสาระการเรียนรู้คณิตศาสตร์")
		if got == nil {
			t.Fatal("expected non-nil empty slice, got nil")
		}
		if len(got) != 0 {
			t.Fatalf("expected 0 candidates, got %d", len(got))
		}
	})

	t.Run("filters placeholders and blank names, prioritizes matching department", func(t *testing.T) {
		users := []models.User{
			{ID: "u1", Name: "กนกวรรณ ภาษาไทย", Email: "kanokwan@tn.ac.th", Role: "TEACHER", Department: "กลุ่มสาระการเรียนรู้ภาษาไทย"},
			{ID: "u2", Name: " placeholder ", Email: "teacher_1a2b3c4d@tn.ac.th", Role: "TEACHER", Department: "กลุ่มสาระการเรียนรู้คณิตศาสตร์"},
			{ID: "u3", Name: "   ", Email: "blank@tn.ac.th", Role: "TEACHER", Department: "กลุ่มสาระการเรียนรู้คณิตศาสตร์"},
			{ID: "u4", Name: "ขจรศักดิ์ คณิต", Email: "kajorn@tn.ac.th", Role: "DEPT_HEAD", Department: "กลุ่มสาระการเรียนรู้คณิตศาสตร์"},
			{ID: "u5", Name: "คชา วิชาการ", Email: "kacha@tn.ac.th", Role: "ACADEMIC", Department: "กลุ่มสาระการเรียนรู้วิทยาศาสตร์และเทคโนโลยี"},
			{ID: "u6", Name: "งดงาม แอดมิน", Email: "ngodngam@tn.ac.th", Role: "ADMIN", Department: "กลุ่มสาระการเรียนรู้คณิตศาสตร์"},
			{ID: "u7", Name: "จินดา ที่ปรึกษา", Email: "jinda@tn.ac.th", Role: "ADVISOR", Department: "กลุ่มสาระการเรียนรู้ภาษาต่างประเทศ"},
		}

		got := buildCoTeacherCandidates(users, "กลุ่มสาระการเรียนรู้คณิตศาสตร์")
		if len(got) != 5 {
			t.Fatalf("expected 5 eligible candidates, got %d: %+v", len(got), got)
		}

		wantIDs := []string{"u4", "u6", "u1", "u5", "u7"}
		for i, wantID := range wantIDs {
			if got[i].ID != wantID {
				t.Fatalf("index %d: expected id %q, got %q (all: %+v)", i, wantID, got[i].ID, got)
			}
		}
	})

	t.Run("empty courseDepartment preserves input order", func(t *testing.T) {
		users := []models.User{
			{ID: "u1", Name: "ก", Email: "a@tn.ac.th", Department: "A"},
			{ID: "u2", Name: "ข", Email: "b@tn.ac.th", Department: "B"},
		}
		got := buildCoTeacherCandidates(users, "")
		if len(got) != 2 || got[0].ID != "u1" || got[1].ID != "u2" {
			t.Fatalf("unexpected order: %+v", got)
		}
	})
}
