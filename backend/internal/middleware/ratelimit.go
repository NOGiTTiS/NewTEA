package middleware

import (
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
)

type rateBucket struct {
	count     int
	expiresAt time.Time
}

// NewRateLimiter creates an in-memory fixed-window rate limiter using Go stdlib only.
func NewRateLimiter(max int, window time.Duration, keyFn func(*fiber.Ctx) string, limitMessage string) fiber.Handler {
	var mu sync.Mutex
	buckets := make(map[string]rateBucket)

	return func(c *fiber.Ctx) error {
		key := keyFn(c)
		now := time.Now()

		mu.Lock()
		// Lazy periodic cleanup if map grows large
		if len(buckets) > 5000 {
			for k, b := range buckets {
				if now.After(b.expiresAt) {
					delete(buckets, k)
				}
			}
		}

		b, exists := buckets[key]
		if !exists || now.After(b.expiresAt) {
			buckets[key] = rateBucket{count: 1, expiresAt: now.Add(window)}
			mu.Unlock()
			return c.Next()
		}

		if b.count >= max {
			mu.Unlock()
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error": limitMessage,
			})
		}

		b.count++
		buckets[key] = b
		mu.Unlock()
		return c.Next()
	}
}
