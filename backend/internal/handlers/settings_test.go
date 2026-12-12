package handlers

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gofiber/fiber/v2"
)

func TestUploadSettingImage_RejectsSVGAndTraversal(t *testing.T) {
	app := fiber.New()
	app.Post("/upload", UploadSettingImage)

	// 1. Reject .svg upload (Stored XSS risk)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, _ := writer.CreateFormFile("file", "logo.svg")
	_, _ = part.Write([]byte(`<svg onload="alert(1)"></svg>`))
	_ = writer.WriteField("type", "logo")
	_ = writer.Close()

	req := httptest.NewRequest(http.MethodPost, "/upload", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	resp, err := app.Test(req)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("expected 400 for .svg upload, got %d", resp.StatusCode)
	}

	// 2. Reject path traversal in `type` field even with valid PNG magic bytes
	var body2 bytes.Buffer
	writer2 := multipart.NewWriter(&body2)
	part2, _ := writer2.CreateFormFile("file", "logo.png")
	_, _ = part2.Write([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})
	_ = writer2.WriteField("type", "../../evil")
	_ = writer2.Close()

	req2 := httptest.NewRequest(http.MethodPost, "/upload", &body2)
	req2.Header.Set("Content-Type", writer2.FormDataContentType())
	resp2, err := app.Test(req2)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp2.StatusCode != http.StatusBadRequest {
		t.Errorf("expected 400 for traversal type, got %d", resp2.StatusCode)
	}

	// 3. Reject disguised executable claiming .png
	var body3 bytes.Buffer
	writer3 := multipart.NewWriter(&body3)
	part3, _ := writer3.CreateFormFile("file", "fake.png")
	_, _ = part3.Write([]byte("MZ\x90\x00This is not a PNG"))
	_ = writer3.WriteField("type", "logo")
	_ = writer3.Close()

	req3 := httptest.NewRequest(http.MethodPost, "/upload", &body3)
	req3.Header.Set("Content-Type", writer3.FormDataContentType())
	resp3, err := app.Test(req3)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp3.StatusCode != http.StatusBadRequest {
		t.Errorf("expected 400 for disguised .png, got %d", resp3.StatusCode)
	}
}

func TestUpdateAssessmentCriteria_Validation(t *testing.T) {
	app := fiber.New()
	app.Put("/criteria", UpdateAssessmentCriteria)

	// Invalid monotonicity: excellent < good
	payload := `{"desirable":{"excellentMinGrade":1.0,"goodMinGrade":2.0,"passMinGrade":0.0},"reading":{"excellentMinGrade":2.0,"goodMinGrade":1.0,"passMinGrade":0.0},"competency":{"excellentMinGrade":2.0,"goodMinGrade":1.0,"passMinGrade":0.0},"specialGradeRules":{"msLevel":1,"rLevel":1}}`
	req := httptest.NewRequest(http.MethodPut, "/criteria", bytes.NewBufferString(payload))
	req.Header.Set("Content-Type", "application/json")
	resp, err := app.Test(req)
	if err != nil {
		t.Fatalf("app.Test failed: %v", err)
	}
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("expected 400 for invalid criteria order, got %d", resp.StatusCode)
	}
}
