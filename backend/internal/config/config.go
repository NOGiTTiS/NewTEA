package config

import (
	"fmt"
	"os"
	"strings"
)

type Config struct {
	Environment          string
	Port                 string
	DatabaseURL          string
	AllowedOrigins       string
	BetterAuthSecret     string
	BootstrapSetupToken  string
	UploadDir            string
	InitialAdminEmail    string
	InitialAdminPassword string
}

func LoadConfig() *Config {
	env := os.Getenv("ENVIRONMENT")
	if env == "" {
		env = "development"
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = os.Getenv("BACKEND_PORT")
	}
	if port == "" {
		port = "8080"
	}

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		host := os.Getenv("DB_HOST")
		if host == "" {
			host = "localhost"
		}
		port := os.Getenv("DB_PORT")
		if port == "" {
			port = "5432"
		}
		user := os.Getenv("DB_USER")
		if user == "" {
			user = os.Getenv("POSTGRES_USER")
		}
		if user == "" {
			user = "tea_user"
		}
		pass := os.Getenv("DB_PASSWORD")
		if pass == "" {
			pass = os.Getenv("POSTGRES_PASSWORD")
		}
		if pass == "" {
			pass = "tea_password"
		}
		name := os.Getenv("DB_NAME")
		if name == "" {
			name = os.Getenv("POSTGRES_DB")
		}
		if name == "" {
			name = "tunorth-tea_db"
		}
		sslmode := os.Getenv("DB_SSLMODE")
		if sslmode == "" {
			sslmode = "disable"
		}
		dbURL = fmt.Sprintf("postgres://%s:%s@%s:%s/%s?sslmode=%s&TimeZone=Asia/Bangkok", user, pass, host, port, name, sslmode)
	} else if !strings.Contains(dbURL, "TimeZone=") {
		if strings.Contains(dbURL, "?") {
			dbURL += "&TimeZone=Asia/Bangkok"
		} else {
			dbURL += "?TimeZone=Asia/Bangkok"
		}
	}

	origins := os.Getenv("ALLOWED_ORIGINS")
	if origins == "" {
		if strings.EqualFold(env, "production") {
			origins = "https://tea.tn.ac.th,http://192.168.165.11:8010"
		} else {
			origins = "https://tea.tn.ac.th,http://tea.local,http://192.168.165.11:8010,http://localhost:3000,http://127.0.0.1:3000,http://localhost:8010"
		}
	}

	authSecret := os.Getenv("BETTER_AUTH_SECRET")
	if authSecret == "" && !strings.EqualFold(env, "production") {
		authSecret = "tunorth-newtea-super-secret-key-2026-phase1"
	}

	bootstrapToken := os.Getenv("BOOTSTRAP_SETUP_TOKEN")
	uploadDir := os.Getenv("UPLOAD_DIR")
	if uploadDir == "" {
		uploadDir = "./uploads"
	}

	initialEmail := os.Getenv("INITIAL_ADMIN_EMAIL")
	if initialEmail == "" {
		initialEmail = "admin@tn.ac.th"
	}
	initialPassword := os.Getenv("INITIAL_ADMIN_PASSWORD")

	return &Config{
		Environment:          env,
		Port:                 port,
		DatabaseURL:          dbURL,
		AllowedOrigins:       origins,
		BetterAuthSecret:     authSecret,
		BootstrapSetupToken:  bootstrapToken,
		UploadDir:            uploadDir,
		InitialAdminEmail:    initialEmail,
		InitialAdminPassword: initialPassword,
	}
}
