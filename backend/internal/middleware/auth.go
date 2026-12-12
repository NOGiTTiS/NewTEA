package middleware

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"net/url"
	"os"
	"strings"
	"time"

	"newtea-backend/internal/database"
	"newtea-backend/internal/models"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
)

var betterAuthSecret string

// SetAuthSecret configures the Better Auth HMAC secret used to verify signed session cookies
func SetAuthSecret(secret string) {
	betterAuthSecret = secret
}

func getAuthSecret() string {
	if betterAuthSecret != "" {
		return betterAuthSecret
	}
	return os.Getenv("BETTER_AUTH_SECRET")
}

// IsSuperAdmin returns true when the user has SUPER_ADMIN role
func IsSuperAdmin(user *models.User) bool {
	return user != nil && strings.EqualFold(user.Role, "SUPER_ADMIN")
}

// IsAdminOrAbove returns true for SUPER_ADMIN or ADMIN
func IsAdminOrAbove(user *models.User) bool {
	return user != nil && (strings.EqualFold(user.Role, "SUPER_ADMIN") || strings.EqualFold(user.Role, "ADMIN"))
}

// IsAcademicOrAbove returns true for SUPER_ADMIN, ADMIN, or ACADEMIC
func IsAcademicOrAbove(user *models.User) bool {
	return user != nil && (strings.EqualFold(user.Role, "SUPER_ADMIN") || strings.EqualFold(user.Role, "ADMIN") || strings.EqualFold(user.Role, "ACADEMIC"))
}

// VerifyBetterAuthCookieSignature verifies Better Auth's `<token>.<base64_hmac_sha256>` cookie value
func VerifyBetterAuthCookieSignature(rawValue string, secret string) (string, bool) {
	if rawValue == "" {
		return "", false
	}
	decoded, err := url.PathUnescape(rawValue)
	if err == nil && decoded != "" {
		rawValue = decoded
	}

	lastDot := strings.LastIndex(rawValue, ".")
	if lastDot <= 0 || lastDot >= len(rawValue)-1 {
		return "", false
	}

	tokenPart := rawValue[:lastDot]
	sigPart := rawValue[lastDot+1:]

	if secret == "" {
		return "", false
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(tokenPart))
	expectedSig := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(sigPart), []byte(expectedSig)) {
		return "", false
	}
	return tokenPart, true
}

type tokenCandidate struct {
	token      string
	fromCookie bool
}

// extractTokenCandidates retrieves all candidate session tokens in priority order.
// __Secure-better-auth.session_token is checked before better-auth.session_token to match Better Auth.
func extractTokenCandidates(c *fiber.Ctx) []tokenCandidate {
	var candidates []tokenCandidate

	// 1. Authorization Bearer header
	authHeader := c.Get("Authorization")
	if authHeader != "" && strings.HasPrefix(authHeader, "Bearer ") {
		if tok := strings.TrimPrefix(authHeader, "Bearer "); tok != "" {
			candidates = append(candidates, tokenCandidate{token: tok, fromCookie: false})
		}
	}

	// 2. Custom header
	if customHeader := c.Get("X-Session-Token"); customHeader != "" {
		candidates = append(candidates, tokenCandidate{token: customHeader, fromCookie: false})
	}

	// 3. Secure Better Auth cookie (checked first, matching Better Auth's __Secure- prefix precedence)
	if tok := c.Cookies("__Secure-better-auth.session_token"); tok != "" {
		candidates = append(candidates, tokenCandidate{token: tok, fromCookie: true})
	}

	// 4. Standard Better Auth session cookie
	if tok := c.Cookies("better-auth.session_token"); tok != "" {
		candidates = append(candidates, tokenCandidate{token: tok, fromCookie: true})
	}

	return candidates
}

// findSessionAndUser locates session and user from DB and verifies signed cookie HMAC when applicable
func findSessionAndUser(rawToken string, fromCookie bool) (*models.Session, *models.User, error) {
	if rawToken == "" {
		return nil, nil, fiber.ErrUnauthorized
	}

	tokenCandidate := rawToken
	if fromCookie {
		secret := getAuthSecret()
		if strings.Contains(rawToken, ".") {
			verified, ok := VerifyBetterAuthCookieSignature(rawToken, secret)
			if !ok {
				return nil, nil, fiber.ErrUnauthorized
			}
			tokenCandidate = verified
		} else if secret != "" {
			// Unsigned cookies are rejected when BETTER_AUTH_SECRET is configured
			return nil, nil, fiber.ErrUnauthorized
		}
	} else if strings.Contains(rawToken, ".") {
		// Header tokens containing a signature must also verify against secret if configured
		secret := getAuthSecret()
		if secret != "" {
			if verified, ok := VerifyBetterAuthCookieSignature(rawToken, secret); ok {
				tokenCandidate = verified
			} else {
				return nil, nil, fiber.ErrUnauthorized
			}
		} else {
			lastDot := strings.LastIndex(rawToken, ".")
			tokenCandidate = rawToken[:lastDot]
		}
	}

	var session models.Session
	err := database.DB.Where("token = ? AND expires_at > ?", tokenCandidate, time.Now()).First(&session).Error
	if err != nil {
		return nil, nil, err
	}

	var user models.User
	err = database.DB.Where("id = ?", session.UserID).First(&user).Error
	if err != nil {
		return nil, nil, err
	}

	return &session, &user, nil
}

// Authenticate enforces authentication and attaches User & Session to Fiber context
func Authenticate(c *fiber.Ctx) error {
	candidates := extractTokenCandidates(c)
	if len(candidates) == 0 {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
			"error": "Unauthorized: Missing session token",
		})
	}

	for _, cand := range candidates {
		session, user, err := findSessionAndUser(cand.token, cand.fromCookie)
		if err == nil && user != nil {
			c.Locals("user", *user)
			c.Locals("session", *session)
			c.Locals("authFromCookie", cand.fromCookie)
			return c.Next()
		}
	}

	return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
		"error": "Unauthorized: Invalid or expired session",
	})
}

// OptionalAuthenticate attempts to load user from session if present, but doesn't block unauthenticated callers
func OptionalAuthenticate(c *fiber.Ctx) error {
	for _, cand := range extractTokenCandidates(c) {
		session, user, err := findSessionAndUser(cand.token, cand.fromCookie)
		if err == nil && user != nil {
			c.Locals("user", *user)
			c.Locals("session", *session)
			break
		}
	}
	return c.Next()
}

// RequireRole checks if the authenticated user has one of the allowed roles (SUPER_ADMIN has universal bypass)
func RequireRole(allowedRoles ...string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		userVal := c.Locals("user")
		if userVal == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error": "Unauthorized: Please log in to continue",
			})
		}

		user, ok := userVal.(models.User)
		if !ok {
			return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
				"error": "Internal Server Error: Invalid user context",
			})
		}

		// SUPER_ADMIN has universal access
		if IsSuperAdmin(&user) {
			return c.Next()
		}

		for _, role := range allowedRoles {
			if strings.EqualFold(user.Role, role) {
				return c.Next()
			}
		}

		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
			"error":         "Forbidden: You do not have permission to access this resource",
			"requiredRoles": allowedRoles,
			"currentRole":   user.Role,
		})
	}
}

func resolveCourseForAuth(c *fiber.Ctx) (*models.User, *models.Course, error) {
	user := GetCurrentUser(c)
	if user == nil {
		return nil, nil, c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
			"error": "Unauthorized: Please log in to continue",
		})
	}

	courseIDStr := c.Params("id")
	if courseIDStr == "" {
		return nil, nil, c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Missing course ID",
		})
	}

	courseID, err := uuid.Parse(courseIDStr)
	if err != nil {
		return nil, nil, c.Status(fiber.StatusBadRequest).JSON(fiber.Map{
			"error": "Invalid course ID",
		})
	}

	var course models.Course
	if err := database.DB.Where("id = ?", courseID).First(&course).Error; err != nil {
		return nil, nil, c.Status(fiber.StatusNotFound).JSON(fiber.Map{
			"error": "Course not found",
		})
	}

	return user, &course, nil
}

// RequireSameOriginForCookieMutations enforces Origin/Referer/Sec-Fetch-Site validation
// on state-changing requests authenticated via cookies to mitigate CSRF.
func RequireSameOriginForCookieMutations(allowedOrigins string) fiber.Handler {
	allowedSet := make(map[string]bool)
	for _, part := range strings.Split(allowedOrigins, ",") {
		trimmed := strings.TrimRight(strings.TrimSpace(strings.ToLower(part)), "/")
		if trimmed != "" {
			allowedSet[trimmed] = true
		}
	}

	return func(c *fiber.Ctx) error {
		method := strings.ToUpper(c.Method())
		if method == "GET" || method == "HEAD" || method == "OPTIONS" {
			return c.Next()
		}
		fromCookie, _ := c.Locals("authFromCookie").(bool)
		if !fromCookie {
			return c.Next()
		}

		secFetchSite := strings.ToLower(strings.TrimSpace(c.Get("Sec-Fetch-Site")))
		if secFetchSite == "cross-site" {
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Forbidden: Cross-site mutation blocked"})
		}

		origin := strings.TrimRight(strings.TrimSpace(strings.ToLower(c.Get("Origin"))), "/")
		if origin != "" {
			if allowedSet[origin] {
				return c.Next()
			}
			// Also allow matching the request's own Host
			reqHost := strings.ToLower(strings.TrimSpace(c.Hostname()))
			if u, err := url.Parse(origin); err == nil && strings.ToLower(u.Host) == reqHost {
				return c.Next()
			}
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Forbidden: Origin not allowed"})
		}

		if secFetchSite == "same-origin" || secFetchSite == "same-site" || secFetchSite == "" {
			// Browsers always send Origin on cross-origin POST/PUT/PATCH/DELETE; empty Origin+SecFetchSite occurs on same-origin or non-browser CLI
			return c.Next()
		}
		return c.Next()
	}
}

// RequireCourseTeacherOrAdmin ensures the user is SUPER_ADMIN, ADMIN, ACADEMIC, course creator, or co-teacher (write access).
func RequireCourseTeacherOrAdmin(c *fiber.Ctx) error {
	user, course, errResp := resolveCourseForAuth(c)
	if errResp != nil {
		return errResp
	}

	if IsAcademicOrAbove(user) {
		return c.Next()
	}

	if course.CreatedByID == user.ID {
		return c.Next()
	}

	var ct models.CourseTeacher
	if err := database.DB.Where("course_id = ? AND user_id = ?", course.ID, user.ID).First(&ct).Error; err == nil {
		return c.Next()
	}

	return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
		"error": "Forbidden: ท่านไม่มีสิทธิ์เข้าถึงหรือแก้ไขข้อมูลรายวิชานี้ (เฉพาะครูผู้สอนหรือผู้ดูแลระบบ)",
	})
}

// RequireCoursePrimaryOrAdmin restricts destructive/structural course operations to SUPER_ADMIN, ADMIN, ACADEMIC, creator, or primary teacher
func RequireCoursePrimaryOrAdmin(c *fiber.Ctx) error {
	user, course, errResp := resolveCourseForAuth(c)
	if errResp != nil {
		return errResp
	}

	if IsAcademicOrAbove(user) || course.CreatedByID == user.ID {
		return c.Next()
	}

	var ct models.CourseTeacher
	if err := database.DB.Where("course_id = ? AND user_id = ? AND is_primary = ?", course.ID, user.ID, true).First(&ct).Error; err == nil {
		return c.Next()
	}

	return c.Status(fiber.StatusForbidden).JSON(fiber.Map{
		"error": "Forbidden: เฉพาะครูผู้สอนหลัก ผู้สร้างรายวิชา ฝ่ายวิชาการ หรือผู้ดูแลระบบเท่านั้นที่สามารถดำเนินการนี้ได้",
	})
}

// RequireCourseViewer authorizes read-only access to course details, gradebook, verifications, and attachments
func RequireCourseViewer(c *fiber.Ctx) error {
	return RequireCourseTeacherOrAdmin(c)
}

// GetCurrentUser helper retrieves user from locals
func GetCurrentUser(c *fiber.Ctx) *models.User {
	userVal := c.Locals("user")
	if userVal == nil {
		return nil
	}
	user, ok := userVal.(models.User)
	if !ok {
		return nil
	}
	return &user
}
