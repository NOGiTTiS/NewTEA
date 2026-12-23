package main

import (
	"context"
	"log"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"newtea-backend/internal/config"
	"newtea-backend/internal/database"
	"newtea-backend/internal/handlers"
	"newtea-backend/internal/middleware"
	"newtea-backend/internal/services"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/helmet"
	"github.com/gofiber/fiber/v2/middleware/logger"
	"github.com/gofiber/fiber/v2/middleware/recover"
)

func main() {
	cfg := config.LoadConfig()

	// Fail-fast in production if insecure default secrets or DB passwords are still in use
	if strings.EqualFold(cfg.Environment, "production") {
		if cfg.BetterAuthSecret == "" || cfg.BetterAuthSecret == "tunorth-newtea-super-secret-key-2026-phase1" {
			log.Fatal("Fatal: BETTER_AUTH_SECRET must be set to a strong non-default secret in production")
		}
		if strings.Contains(cfg.DatabaseURL, ":tea_password@") || strings.Contains(cfg.DatabaseURL, ":CHANGE_ME_DB_PASSWORD@") {
			log.Fatal("Fatal: Default database password cannot be used in production")
		}
	}

	middleware.SetAuthSecret(cfg.BetterAuthSecret)

	// Initialize Database with GORM & Auto Migrations
	db, err := database.InitDB(cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("Fatal: Database initialization failed: %v", err)
	}
	if syncErr := services.SyncActiveTermEnrollmentStatuses(db); syncErr != nil {
		log.Printf("Warning: failed to sync active-term enrollment statuses: %v", syncErr)
	}

	// Initialize Fiber App with production timeouts, custom error handler, and no Fiber server signature
	app := fiber.New(fiber.Config{
		AppName:      "NewTEA Backend API v1.0",
		BodyLimit:    50 * 1024 * 1024, // 50MB for file uploads
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 120 * time.Second,
		IdleTimeout:  60 * time.Second,
		ErrorHandler: func(c *fiber.Ctx, err error) error {
			code := fiber.StatusInternalServerError
			msg := "Internal Server Error"
			if fe, ok := err.(*fiber.Error); ok {
				code = fe.Code
				msg = fe.Message
			} else {
				log.Printf("[ERROR] %s %s: %v", c.Method(), c.Path(), err)
			}
			return c.Status(code).JSON(fiber.Map{"error": msg})
		},
	})

	// Middlewares
	app.Use(recover.New(recover.Config{
		EnableStackTrace: true,
	}))
	app.Use(helmet.New(helmet.Config{
		XSSProtection:      "0",
		ContentTypeNosniff: "nosniff",
		XFrameOptions:      "SAMEORIGIN",
		ReferrerPolicy:     "strict-origin-when-cross-origin",
	}))
	app.Use(logger.New())

	// CORS Setup
	origins := strings.Join(strings.Split(cfg.AllowedOrigins, ","), ", ")
	app.Use(cors.New(cors.Config{
		AllowOrigins:     origins,
		AllowHeaders:     "Origin, Content-Type, Accept, Authorization, Cookie, X-Session-Token",
		AllowMethods:     "GET, POST, HEAD, PUT, DELETE, PATCH, OPTIONS",
		AllowCredentials: true,
	}))

	// Serve ONLY public branding assets statically; course attachments require authenticated API access
	app.Static("/uploads/branding", filepath.Join(cfg.UploadDir, "branding"))

	// General API Rate Limiter (generous for 150+ concurrent school LAN users behind NAT)
	generalLimiter := middleware.NewRateLimiter(
		600,
		1*time.Minute,
		func(c *fiber.Ctx) string {
			if tok := c.Cookies("better-auth.session_token"); tok != "" {
				return "sess:" + tok
			}
			return "ip:" + c.IP()
		},
		"คำขอมากเกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
	)

	strictLimiter := middleware.NewRateLimiter(
		15,
		1*time.Minute,
		func(c *fiber.Ctx) string {
			return "strict:" + c.IP()
		},
		"มีการทำรายการถี่เกินไป กรุณารอ 1 นาทีแล้วลองใหม่",
	)

	// API Routes Group
	api := app.Group("/api", generalLimiter)

	// ==========================================
	// 1. Public Routes
	// ==========================================
	api.Get("/health", handlers.HealthCheck)
	api.Get("/settings/public", handlers.GetPublicSettings)

	// First SuperAdmin Bootstrap (Protected by BOOTSTRAP_SETUP_TOKEN in production)
	api.Post("/users/setup-first-admin", strictLimiter, middleware.OptionalAuthenticate, handlers.SetupFirstAdmin)

	// Auth routes fallback (Handled by Next.js frontend)
	api.All("/auth/*", func(c *fiber.Ctx) error {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
			"error": "Authentication endpoints are handled by Next.js Better Auth frontend",
		})
	})

	// ==========================================
	// 2. Authenticated Routes (Any valid user)
	// ==========================================
	auth := api.Group("", middleware.Authenticate, middleware.RequireSameOriginForCookieMutations(cfg.AllowedOrigins))

	// Current User Profile & Role Check
	auth.Get("/users/me", handlers.GetMe)
	auth.Put("/users/me", handlers.UpdateMe)
	auth.Put("/users/me/password", strictLimiter, handlers.ChangeMyPassword)

	// Rooms & Assessment Criteria (Read)
	auth.Get("/rooms", handlers.GetRooms)
	auth.Get("/settings/assessment-criteria", handlers.GetAssessmentCriteria)

	// Advisor Dashboard & Reference
	auth.Get("/advisors", handlers.GetRoomAdvisors)
	auth.Get("/advisor/my-rooms", handlers.GetAdvisorRooms)
	auth.Get("/advisor/room/:roomId", handlers.GetAdvisorRoomDashboard)

	// Read Students & Terms
	auth.Get("/students", handlers.GetStudents)
	auth.Get("/students/:id", handlers.GetStudentByID)
	auth.Get("/terms", handlers.GetAcademicTerms)
	auth.Get("/terms/:id/milestones", handlers.GetMilestones)

	// Courses Listing & Creation (Exclude ADVISOR from creating courses)
	auth.Get("/courses", handlers.GetCourses)
	auth.Post("/courses", middleware.RequireRole("TEACHER", "DEPT_HEAD", "ACADEMIC", "ADMIN"), handlers.CreateCourse)

	// Course Read & Attachment Download (Course teachers, Dept Head of dept, Academic, Admin, SuperAdmin)
	courseView := auth.Group("/courses/:id", middleware.RequireCourseViewer)
	courseView.Get("", handlers.GetCourseByID)
	courseView.Get("/gradebook", handlers.GetGradebook)
	courseView.Get("/verifications", handlers.GetCourseVerifications)
	courseView.Get("/attachments/file", handlers.ServeCourseAttachmentFile)

	// ==========================================
	// 3. Course Owner / Co-Teacher / Admin Protected
	// ==========================================
	courseMgmt := auth.Group("/courses/:id", middleware.RequireCourseTeacherOrAdmin)
	courseMgmt.Put("", middleware.RequireCoursePrimaryOrAdmin, handlers.UpdateCourse)

	// Primary Teacher / Creator / Academic / Admin / SuperAdmin only for destructive, structural & submission ops
	courseMgmt.Delete("", middleware.RequireCoursePrimaryOrAdmin, handlers.DeleteCourse)
	courseMgmt.Get("/co-teachers/candidates", middleware.RequireCoursePrimaryOrAdmin, handlers.GetCoTeacherCandidates)
	courseMgmt.Post("/co-teachers", middleware.RequireCoursePrimaryOrAdmin, handlers.AddCoTeacher)
	courseMgmt.Put("/teachers/:teacherId", middleware.RequireCoursePrimaryOrAdmin, handlers.UpdateCourseTeacherRooms)
	courseMgmt.Delete("/co-teachers/:teacherId", middleware.RequireCoursePrimaryOrAdmin, handlers.RemoveCoTeacher)
	courseMgmt.Post("/columns/reset", middleware.RequireCoursePrimaryOrAdmin, handlers.ResetScoreColumnsToDefault)
	courseMgmt.Post("/columns", middleware.RequireCoursePrimaryOrAdmin, handlers.CreateScoreColumn)
	courseMgmt.Put("/columns/:colId", middleware.RequireCoursePrimaryOrAdmin, handlers.UpdateScoreColumn)
	courseMgmt.Delete("/columns/:colId", middleware.RequireCoursePrimaryOrAdmin, handlers.DeleteScoreColumn)
	courseMgmt.Put("/attendance-config", middleware.RequireCoursePrimaryOrAdmin, handlers.UpdateCourseAttendanceConfig)
	courseMgmt.Post("/verifications/submit", middleware.RequireCoursePrimaryOrAdmin, handlers.SubmitCourseVerification)

	// Room-Scoped Gradebook Editing, Attachments & Unlock Requests
	courseMgmt.Post("/scores", handlers.BatchSaveScores)
	courseMgmt.Put("/evaluations/:evalId", handlers.UpdateStudentEvaluation)
	courseMgmt.Post("/evaluations/batch", handlers.BatchSaveEvaluations)
	courseMgmt.Post("/evaluations/auto-calculate", handlers.AutoCalculateEvaluations)
	courseMgmt.Post("/attachments", strictLimiter, handlers.UploadCourseAttachment)
	courseMgmt.Delete("/attachments/:type", handlers.DeleteCourseAttachment)
	courseMgmt.Post("/verifications/request-unlock", handlers.RequestCourseUnlock)
	courseMgmt.Post("/sync-students", handlers.SyncCourseStudents)

	// Unlock Request Decisions (Dept Head, Academic, Admin, SuperAdmin)
	auth.Post("/courses/:id/verifications/approve-unlock", middleware.RequireRole("ADMIN", "ACADEMIC", "DEPT_HEAD"), handlers.ApproveCourseUnlock)
	auth.Post("/courses/:id/verifications/reject-unlock", middleware.RequireRole("ADMIN", "ACADEMIC", "DEPT_HEAD"), handlers.RejectCourseUnlock)

	// ==========================================
	// 4. Department Head & Admin Routes (SUPER_ADMIN, ADMIN, DEPT_HEAD)
	// ==========================================
	deptHead := auth.Group("", middleware.RequireRole("ADMIN", "DEPT_HEAD"))
	deptHead.Get("/dept-head/courses", handlers.GetDeptHeadCourses)
	deptHead.Post("/courses/:id/verifications/dept-head", handlers.ReviewDeptHeadVerification)

	// ==========================================
	// 5. Academic Affairs & Admin Routes (SUPER_ADMIN, ADMIN, ACADEMIC)
	// ==========================================
	academic := auth.Group("", middleware.RequireRole("ADMIN", "ACADEMIC"))
	academic.Get("/academic/overview", handlers.GetAcademicOverview)
	academic.Post("/courses/:id/verifications/academic", handlers.ReviewAcademicVerification)
	academic.Post("/courses/:id/verifications/sgs", handlers.ToggleSGSTransferred)

	// Academic & Executive Reporting Suite
	academic.Get("/academic/reports/performance", handlers.GetAcademicPerformanceReport)
	academic.Get("/academic/reports/at-risk", handlers.GetAcademicAtRiskReport)
	academic.Get("/academic/reports/compliance", handlers.GetAcademicComplianceReport)

	// Students Management (Mutations)
	academic.Post("/students", handlers.CreateStudent)
	academic.Put("/students/:id", handlers.UpdateStudent)
	academic.Delete("/students/:id", handlers.DeleteStudent)
	academic.Patch("/students/:id/status", handlers.UpdateStudentStatus)
	academic.Post("/students/import", strictLimiter, handlers.ImportStudents)
	academic.Get("/templates/students", handlers.GetStudentTemplate)
	academic.Get("/templates/students.xlsx", handlers.GetStudentTemplateXlsx)
	academic.Post("/students/bulk-delete", handlers.BulkDeleteStudents)
	academic.Post("/students/reindex-sgs", handlers.ReindexStudentsSGS)

	// Year-End Rollover & Promotion (Academic Year Transition)
	academic.Get("/students/rollover/preview", handlers.GetRolloverPreview)
	academic.Post("/students/rollover/graduate-m6", handlers.GraduateM6Students)
	academic.Post("/students/rollover/promote", handlers.PromoteStudents)

	// Academic Terms & Milestones Management (Create/Update/Activate/Milestones)
	academic.Post("/terms", handlers.CreateAcademicTerm)
	academic.Put("/terms/:id", handlers.UpdateAcademicTerm)
	academic.Patch("/terms/:id/activate", handlers.ActivateAcademicTerm)
	academic.Put("/terms/:id/milestones", handlers.UpdateMilestones)
	academic.Post("/terms/:id/milestones", handlers.CreateMilestone)
	academic.Delete("/terms/:id/milestones/:milestoneId", handlers.DeleteMilestone)
	academic.Post("/terms/:id/milestones/reset", handlers.ResetMilestones)

	// Testing & Demo Sandbox (SUPER_ADMIN, ADMIN, ACADEMIC)
	academic.Get("/admin/testing/status", handlers.GetTestingStatus)
	academic.Post("/admin/testing/seed-demo", strictLimiter, handlers.SeedDemoData)
	academic.Post("/admin/testing/clean-demo", strictLimiter, handlers.CleanDemoData)

	// ==========================================
	// 6. Administrator Routes (SUPER_ADMIN, ADMIN)
	// ==========================================
	admin := auth.Group("", middleware.RequireRole("ADMIN"))

	// Advisors Assignment & Import
	admin.Post("/advisors", handlers.CreateOrAssignAdvisor)
	admin.Put("/advisors/:id", handlers.UpdateAdvisor)
	admin.Delete("/advisors/:id", handlers.DeleteAdvisor)
	admin.Post("/advisors/import", strictLimiter, handlers.ImportAdvisors)
	admin.Get("/templates/advisors", handlers.GetAdvisorTemplate)
	admin.Get("/templates/advisors.xlsx", handlers.GetAdvisorTemplateXlsx)

	// Classroom Addition (Delete restricted to SUPER_ADMIN)
	admin.Post("/rooms", handlers.CreateRoom)

	// Assessment Criteria 3D (Tab 3 in /admin/settings)
	admin.Put("/settings/assessment-criteria", handlers.UpdateAssessmentCriteria)

	// User & Role Management (RBAC & Full CRUD & Import; SUPER_ADMIN accounts protected in handlers)
	admin.Get("/users", handlers.GetUsers)
	admin.Get("/users/template", handlers.GetUserTemplate)
	admin.Get("/users/template.xlsx", handlers.GetUserTemplateXlsx)
	admin.Get("/templates/users", handlers.GetUserTemplate)
	admin.Get("/templates/users.xlsx", handlers.GetUserTemplateXlsx)
	admin.Post("/users", handlers.CreateUser)
	admin.Post("/users/import", strictLimiter, handlers.ImportUsers)
	admin.Put("/users/:id", handlers.UpdateUser)
	admin.Delete("/users/:id", handlers.DeleteUser)
	admin.Post("/users/:id/reset-password", handlers.ResetUserPassword)
	admin.Patch("/users/:id/role", handlers.UpdateUserRole)
	admin.Patch("/users/:id/department", handlers.UpdateUserDepartment)

	// ==========================================
	// 7. Super Administrator Only Routes (SUPER_ADMIN)
	// ==========================================
	superAdmin := auth.Group("", middleware.RequireRole("SUPER_ADMIN"))

	// Destructive Structural Deletes
	superAdmin.Delete("/rooms/:id", handlers.DeleteRoom)
	superAdmin.Delete("/terms/:id", handlers.DeleteAcademicTerm)
	superAdmin.Post("/students/delete-by-scope", handlers.DeleteStudentsByScope)
	superAdmin.Post("/admin/testing/reset-production", strictLimiter, handlers.ResetProductionData)

	// General Settings, Branding & Auto Theme (Tabs 1 & 2 in /admin/settings)
	superAdmin.Get("/settings", handlers.GetAllSettings)
	superAdmin.Put("/settings", handlers.UpdateSystemSettings)
	superAdmin.Post("/settings/upload-image", handlers.UploadSettingImage)

	// Graceful Shutdown on SIGINT / SIGTERM
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("NewTEA Backend running on port %s (Allowed Origins: %s)", cfg.Port, origins)
		if err := app.Listen(":" + cfg.Port); err != nil {
			log.Printf("Server listen exited: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("Shutting down NewTEA Backend gracefully...")
	if err := app.ShutdownWithTimeout(15 * time.Second); err != nil {
		log.Printf("Warning: Graceful shutdown timeout: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		_ = sqlDB.Close()
	}
	log.Println("NewTEA Backend stopped cleanly.")
}
