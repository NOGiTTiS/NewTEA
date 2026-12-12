package handlers

import "testing"

func TestIsValidStudentStatus(t *testing.T) {
	valid := []string{"ACTIVE", "active", "TRANSFERRED", "RESIGNED", "GRADUATED", "SUSPENDED", "  suspended  "}
	for _, s := range valid {
		if !isValidStudentStatus(s) {
			t.Errorf("expected isValidStudentStatus(%q) = true", s)
		}
	}

	invalid := []string{"", "UNKNOWN", "DELETED", "DROPPED", "ENROLLED"}
	for _, s := range invalid {
		if isValidStudentStatus(s) {
			t.Errorf("expected isValidStudentStatus(%q) = false", s)
		}
	}
}
