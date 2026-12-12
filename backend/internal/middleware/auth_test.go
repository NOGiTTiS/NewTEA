package middleware

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
)

func TestNewRateLimiter(t *testing.T) {
	app := fiber.New()
	app.Use(NewRateLimiter(2, time.Minute, func(c *fiber.Ctx) string {
		return "test-client"
	}, "rate limit exceeded"))
	app.Get("/ping", func(c *fiber.Ctx) error {
		return c.SendStatus(fiber.StatusOK)
	})

	for i := 1; i <= 2; i++ {
		req := httptest.NewRequest("GET", "/ping", nil)
		resp, err := app.Test(req)
		if err != nil {
			t.Fatalf("request %d failed: %v", i, err)
		}
		if resp.StatusCode != fiber.StatusOK {
			t.Fatalf("request %d expected 200, got %d", i, resp.StatusCode)
		}
	}

	req3 := httptest.NewRequest("GET", "/ping", nil)
	resp3, err := app.Test(req3)
	if err != nil {
		t.Fatalf("request 3 failed: %v", err)
	}
	if resp3.StatusCode != fiber.StatusTooManyRequests {
		t.Fatalf("request 3 expected 429, got %d", resp3.StatusCode)
	}
}

func TestRequireSameOriginForCookieMutations(t *testing.T) {
	newApp := func(fromCookie bool) *fiber.App {
		app := fiber.New()
		app.Use(func(c *fiber.Ctx) error {
			c.Locals("authFromCookie", fromCookie)
			return c.Next()
		})
		app.Use(RequireSameOriginForCookieMutations("https://tea.tn.ac.th"))
		app.All("/mutate", func(c *fiber.Ctx) error {
			return c.SendStatus(fiber.StatusOK)
		})
		return app
	}

	// 1. Safe GET with cookie + foreign Origin -> allowed (200)
	req1 := httptest.NewRequest("GET", "/mutate", nil)
	req1.Header.Set("Origin", "https://evil.example")
	resp1, err := newApp(true).Test(req1)
	if err != nil {
		t.Fatalf("GET test failed: %v", err)
	}
	if resp1.StatusCode != fiber.StatusOK {
		t.Fatalf("expected GET 200, got %d", resp1.StatusCode)
	}

	// 2. Bearer-only POST (authFromCookie=false) + foreign Origin -> allowed (200)
	req2 := httptest.NewRequest("POST", "/mutate", nil)
	req2.Header.Set("Origin", "https://evil.example")
	resp2, err := newApp(false).Test(req2)
	if err != nil {
		t.Fatalf("Bearer POST test failed: %v", err)
	}
	if resp2.StatusCode != fiber.StatusOK {
		t.Fatalf("expected Bearer POST 200, got %d", resp2.StatusCode)
	}

	// 3. Cookie POST with matching Origin -> allowed (200)
	req3 := httptest.NewRequest("POST", "/mutate", nil)
	req3.Header.Set("Origin", "https://tea.tn.ac.th")
	resp3, err := newApp(true).Test(req3)
	if err != nil {
		t.Fatalf("Allowed origin POST test failed: %v", err)
	}
	if resp3.StatusCode != fiber.StatusOK {
		t.Fatalf("expected allowed origin POST 200, got %d", resp3.StatusCode)
	}

	// 4. Cookie POST with foreign Origin -> blocked (403)
	req4 := httptest.NewRequest("POST", "/mutate", nil)
	req4.Header.Set("Origin", "https://evil.example")
	resp4, err := newApp(true).Test(req4)
	if err != nil {
		t.Fatalf("Foreign origin POST test failed: %v", err)
	}
	if resp4.StatusCode != fiber.StatusForbidden {
		t.Fatalf("expected foreign origin POST 403, got %d", resp4.StatusCode)
	}

	// 5. Cookie POST with Sec-Fetch-Site: cross-site -> blocked (403)
	req5 := httptest.NewRequest("POST", "/mutate", nil)
	req5.Header.Set("Sec-Fetch-Site", "cross-site")
	resp5, err := newApp(true).Test(req5)
	if err != nil {
		t.Fatalf("Cross-site POST test failed: %v", err)
	}
	if resp5.StatusCode != fiber.StatusForbidden {
		t.Fatalf("expected cross-site POST 403, got %d", resp5.StatusCode)
	}
}
