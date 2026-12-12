package utils

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"math/big"
	"strings"

	"golang.org/x/crypto/scrypt"
	"golang.org/x/text/unicode/norm"
)

// GenerateRandomPassword generates a cryptographically random temporary password
// containing uppercase, lowercase, and digits with at least `length` characters (min 12).
func GenerateRandomPassword(length int) (string, error) {
	if length < 12 {
		length = 12
	}
	const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ"
	const lower = "abcdefghijkmnopqrstuvwxyz"
	const digits = "23456789"
	const all = upper + lower + digits + "@#$%"

	pick := func(charset string) (byte, error) {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(charset))))
		if err != nil {
			return 0, err
		}
		return charset[n.Int64()], nil
	}

	buf := make([]byte, length)
	var err error
	if buf[0], err = pick(upper); err != nil {
		return "", err
	}
	if buf[1], err = pick(lower); err != nil {
		return "", err
	}
	if buf[2], err = pick(digits); err != nil {
		return "", err
	}
	for i := 3; i < length; i++ {
		if buf[i], err = pick(all); err != nil {
			return "", err
		}
	}
	// Fisher-Yates shuffle with crypto/rand
	for i := length - 1; i > 0; i-- {
		j, err := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		if err != nil {
			return "", err
		}
		buf[i], buf[j.Int64()] = buf[j.Int64()], buf[i]
	}
	return string(buf), nil
}

// HashPassword hashes a password using Scrypt to match Better Auth's format:
// saltHex:keyHex (salt = 16 bytes hex, key = 64 bytes scrypt derived key hex)
// Parameters: N=16384, r=16, p=1, dkLen=64
func HashPassword(password string) (string, error) {
	if len(password) == 0 {
		return "", fmt.Errorf("password cannot be empty")
	}

	saltBytes := make([]byte, 16)
	if _, err := rand.Read(saltBytes); err != nil {
		return "", fmt.Errorf("failed to generate random salt: %w", err)
	}
	saltHex := hex.EncodeToString(saltBytes)

	// Unicode NFKC normalization matching Better Auth utils
	normalized := norm.NFKC.String(password)

	key, err := scrypt.Key([]byte(normalized), []byte(saltHex), 16384, 16, 1, 64)
	if err != nil {
		return "", fmt.Errorf("failed to derive scrypt key: %w", err)
	}

	return fmt.Sprintf("%s:%s", saltHex, hex.EncodeToString(key)), nil
}

// VerifyPassword verifies a plaintext password against Better Auth's saltHex:keyHex Scrypt hash
func VerifyPassword(password, storedHash string) bool {
	if password == "" || storedHash == "" {
		return false
	}

	parts := strings.Split(storedHash, ":")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return false
	}

	expectedKey, err := hex.DecodeString(parts[1])
	if err != nil || len(expectedKey) == 0 {
		return false
	}

	normalized := norm.NFKC.String(password)
	derived, err := scrypt.Key([]byte(normalized), []byte(parts[0]), 16384, 16, 1, len(expectedKey))
	if err != nil {
		return false
	}

	return subtle.ConstantTimeCompare(derived, expectedKey) == 1
}
