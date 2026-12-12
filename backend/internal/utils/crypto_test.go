package utils

import (
	"strings"
	"testing"
)

func TestGenerateRandomPassword(t *testing.T) {
	pw, err := GenerateRandomPassword(12)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(pw) != 12 {
		t.Fatalf("expected length 12, got %d", len(pw))
	}

	var hasUpper, hasLower, hasDigit bool
	for _, r := range pw {
		switch {
		case r >= 'A' && r <= 'Z':
			hasUpper = true
		case r >= 'a' && r <= 'z':
			hasLower = true
		case r >= '0' && r <= '9':
			hasDigit = true
		}
	}
	if !hasUpper || !hasLower || !hasDigit {
		t.Fatalf("expected uppercase, lowercase, and digit in generated password %q", pw)
	}

	pw2, err := GenerateRandomPassword(12)
	if err != nil {
		t.Fatalf("unexpected error on second call: %v", err)
	}
	if pw == pw2 {
		t.Fatalf("expected two calls to produce distinct passwords")
	}

	// Minimum length enforcement
	pwMin, err := GenerateRandomPassword(4)
	if err != nil {
		t.Fatalf("unexpected error for short length: %v", err)
	}
	if len(pwMin) != 12 {
		t.Fatalf("expected minimum length 12, got %d", len(pwMin))
	}
	if strings.ContainsAny(pwMin, " \t\n") {
		t.Fatalf("generated password should not contain whitespace: %q", pwMin)
	}
}
