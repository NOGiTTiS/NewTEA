package handlers

import "testing"

func TestDemoIdentifiersDoNotMatchRealSchoolRecords(t *testing.T) {
	if !IsDemoEmail("demo.teacher1@tn.ac.th") {
		t.Error("expected demo.teacher1@tn.ac.th to be recognized as demo email")
	}
	if IsDemoEmail("somchai@tn.ac.th") || IsDemoEmail("admin@tn.ac.th") {
		t.Error("real school email must not be treated as demo email")
	}

	if !IsDemoStudentCode("990001") || !IsDemoStudentCode("990030") {
		t.Error("expected 990001 and 990030 to be recognized as demo student codes")
	}
	if IsDemoStudentCode("35001") || IsDemoStudentCode("99001") || IsDemoStudentCode("9900001") {
		t.Error("real or differently sized student codes must not match demo student pattern")
	}

	if !IsDemoCourse("ค99101", "[TEST] คณิตศาสตร์พื้นฐาน 1") {
		t.Error("expected ค99101 [TEST] to be recognized as demo course")
	}
	if IsDemoCourse("ค31101", "คณิตศาสตร์พื้นฐาน 1") {
		t.Error("real course must not match demo course")
	}
}

func TestValidateResetProductionRequest(t *testing.T) {
	valid := ResetProductionInput{
		ConfirmText:  ResetProductionConfirmPhrase,
		ResetCourses: true,
	}
	if err := ValidateResetProductionRequest(valid.ConfirmText, valid); err != nil {
		t.Errorf("expected valid reset request, got err: %v", err)
	}

	badPhrase := valid
	badPhrase.ConfirmText = "wrong"
	if err := ValidateResetProductionRequest(badPhrase.ConfirmText, badPhrase); err == nil {
		t.Error("expected error when confirmText does not match RESET-NEWTEA")
	}

	noScope := ResetProductionInput{ConfirmText: ResetProductionConfirmPhrase}
	if err := ValidateResetProductionRequest(noScope.ConfirmText, noScope); err == nil {
		t.Error("expected error when no reset scope is selected")
	}

	termsWithoutCourses := ResetProductionInput{
		ConfirmText: ResetProductionConfirmPhrase,
		ResetTerms:  true,
	}
	if err := ValidateResetProductionRequest(termsWithoutCourses.ConfirmText, termsWithoutCourses); err == nil {
		t.Error("expected error when ResetTerms=true without ResetCourses=true")
	}
}
