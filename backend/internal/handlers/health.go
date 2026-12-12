package handlers

import (
	"newtea-backend/internal/database"
	"newtea-backend/internal/models"

	"github.com/gofiber/fiber/v2"
)

type HealthResponse struct {
	Status    string `json:"status"`
	Version   string `json:"version"`
	Phase     string `json:"phase"`
	Database  string `json:"database"`
	RoomCount int64  `json:"roomCount"`
}

func HealthCheck(c *fiber.Ctx) error {
	if database.DB == nil {
		return c.Status(fiber.StatusServiceUnavailable).JSON(HealthResponse{
			Status:   "error",
			Version:  "1.0.0",
			Phase:    "Phase 7: Academic & Executive Reporting Suite",
			Database: "disconnected",
		})
	}

	sqlDB, err := database.DB.DB()
	if err != nil || sqlDB.Ping() != nil {
		return c.Status(fiber.StatusServiceUnavailable).JSON(HealthResponse{
			Status:   "error",
			Version:  "1.0.0",
			Phase:    "Phase 7: Academic & Executive Reporting Suite",
			Database: "unavailable",
		})
	}

	var roomCount int64
	if err := database.DB.Model(&models.Room{}).Count(&roomCount).Error; err != nil {
		return c.Status(fiber.StatusServiceUnavailable).JSON(HealthResponse{
			Status:   "error",
			Version:  "1.0.0",
			Phase:    "Phase 7: Academic & Executive Reporting Suite",
			Database: "query_error",
		})
	}

	return c.JSON(HealthResponse{
		Status:    "ok",
		Version:   "1.0.0",
		Phase:     "Phase 7: Academic & Executive Reporting Suite",
		Database:  "connected",
		RoomCount: roomCount,
	})
}
