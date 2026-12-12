package handlers

import (
	"bytes"
	"encoding/json"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v2"
)

// internalError logs the underlying error server-side and returns a safe generic message to clients
func internalError(c *fiber.Ctx, status int, publicMsg string, err error) error {
	if err != nil {
		log.Printf("[ERROR] %s (%s %s): %v", publicMsg, c.Method(), c.Path(), err)
	}
	return c.Status(status).JSON(fiber.Map{"error": publicMsg})
}

// escapeLikeWildcards escapes SQL LIKE pattern special characters (%, _, \)
func escapeLikeWildcards(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return s
}

// detectUploadMagicBytes reads the first 512 bytes of an uploaded file and verifies its MIME/header
func detectUploadMagicBytes(fh *multipart.FileHeader, allowedExts map[string]bool) (string, bool) {
	ext := strings.ToLower(filepath.Ext(fh.Filename))
	if !allowedExts[ext] {
		return "", false
	}

	f, err := fh.Open()
	if err != nil {
		return "", false
	}
	defer f.Close()

	buf := make([]byte, 512)
	n, err := f.Read(buf)
	if err != nil && n == 0 {
		return "", false
	}
	head := buf[:n]

	if ext == ".pdf" {
		return "application/pdf", bytes.HasPrefix(head, []byte("%PDF-"))
	}

	if ext == ".ico" {
		// ICO magic header: 00 00 01 00 (or CUR 00 00 02 00)
		isICO := len(head) >= 4 && head[0] == 0x00 && head[1] == 0x00 && (head[2] == 0x01 || head[2] == 0x02) && head[3] == 0x00
		if isICO {
			return "image/x-icon", true
		}
		// Some .ico files are actually PNGs
		return http.DetectContentType(head), http.DetectContentType(head) == "image/png"
	}

	detected := http.DetectContentType(head)
	switch ext {
	case ".png":
		return detected, detected == "image/png"
	case ".jpg", ".jpeg":
		return detected, detected == "image/jpeg"
	case ".gif":
		return detected, detected == "image/gif"
	case ".webp":
		return detected, detected == "image/webp"
	default:
		return detected, false
	}
}

// resolveSafeCourseFile resolves a filename inside baseDir and guarantees path containment
func resolveSafeCourseFile(baseDir string, rawURLOrName string) (string, bool) {
	if rawURLOrName == "" {
		return "", false
	}
	name := rawURLOrName
	if strings.Contains(name, "name=") {
		if idx := strings.LastIndex(name, "name="); idx != -1 {
			name = name[idx+5:]
			if amp := strings.Index(name, "&"); amp != -1 {
				name = name[:amp]
			}
		}
	}
	baseName := filepath.Base(strings.TrimSpace(name))
	if baseName == "" || baseName == "." || baseName == ".." || strings.ContainsAny(baseName, `/\`) {
		return "", false
	}

	absBase, err := filepath.Abs(filepath.Clean(baseDir))
	if err != nil {
		return "", false
	}
	absTarget, err := filepath.Abs(filepath.Join(absBase, baseName))
	if err != nil {
		return "", false
	}
	if !strings.HasPrefix(absTarget, absBase+string(os.PathSeparator)) {
		return "", false
	}
	return absTarget, true
}

// sortRoomIDs sorts room IDs naturally (e.g. "4.1", "4.2", "4.10") with lexical fallback
func sortRoomIDs(rooms []string) {
	sort.Slice(rooms, func(i, j int) bool {
		aParts := strings.Split(strings.TrimSpace(rooms[i]), ".")
		bParts := strings.Split(strings.TrimSpace(rooms[j]), ".")
		if len(aParts) == 2 && len(bParts) == 2 {
			aGrade, aErr1 := strconv.Atoi(aParts[0])
			aNum, aErr2 := strconv.Atoi(aParts[1])
			bGrade, bErr1 := strconv.Atoi(bParts[0])
			bNum, bErr2 := strconv.Atoi(bParts[1])
			if aErr1 == nil && aErr2 == nil && bErr1 == nil && bErr2 == nil {
				if aGrade != bGrade {
					return aGrade < bGrade
				}
				return aNum < bNum
			}
		}
		return rooms[i] < rooms[j]
	})
}

// resolveCourseRooms returns a sorted, deduplicated, non-nil slice of room IDs
func resolveCourseRooms(enrolledRooms []string, targetRoomsJSON string) []string {
	source := enrolledRooms
	if len(source) == 0 && strings.TrimSpace(targetRoomsJSON) != "" {
		var parsed []string
		if err := json.Unmarshal([]byte(targetRoomsJSON), &parsed); err == nil {
			source = parsed
		}
	}

	rooms := make([]string, 0, len(source))
	seen := make(map[string]bool, len(source))
	for _, raw := range source {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || seen[trimmed] {
			continue
		}
		seen[trimmed] = true
		rooms = append(rooms, trimmed)
	}

	sortRoomIDs(rooms)
	return rooms
}
