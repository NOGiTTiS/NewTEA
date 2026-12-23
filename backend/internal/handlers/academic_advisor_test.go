package handlers

import (
	"testing"

	"newtea-backend/internal/models"
)

func TestResolveAdvisorRoomScope(t *testing.T) {
	allRooms := []string{"4.1", "4.2", "5.3"}

	testCases := []struct {
		name               string
		user               *models.User
		assignedInput      []string
		expectedCanViewAll bool
		expectedRooms      []string
	}{
		{
			name:               "SUPER_ADMIN sees all rooms",
			user:               &models.User{ID: "u1", Role: "SUPER_ADMIN"},
			assignedInput:      nil,
			expectedCanViewAll: true,
			expectedRooms:      allRooms,
		},
		{
			name:               "ADMIN sees all rooms",
			user:               &models.User{ID: "u2", Role: "ADMIN"},
			assignedInput:      nil,
			expectedCanViewAll: true,
			expectedRooms:      allRooms,
		},
		{
			name:               "ACADEMIC sees all rooms",
			user:               &models.User{ID: "u3", Role: "ACADEMIC"},
			assignedInput:      nil,
			expectedCanViewAll: true,
			expectedRooms:      allRooms,
		},
		{
			name:               "TEACHER with assigned room sees only assigned rooms",
			user:               &models.User{ID: "u4", Role: "TEACHER"},
			assignedInput:      []string{"5.3"},
			expectedCanViewAll: false,
			expectedRooms:      []string{"5.3"},
		},
		{
			name:               "ADVISOR with assigned rooms sees only assigned rooms",
			user:               &models.User{ID: "u5", Role: "ADVISOR"},
			assignedInput:      []string{"4.1", "4.2"},
			expectedCanViewAll: false,
			expectedRooms:      []string{"4.1", "4.2"},
		},
		{
			name:               "TEACHER with no assigned rooms gets non-nil empty slice",
			user:               &models.User{ID: "u6", Role: "TEACHER"},
			assignedInput:      nil,
			expectedCanViewAll: false,
			expectedRooms:      []string{},
		},
		{
			name:               "Nil user gets non-nil empty slice",
			user:               nil,
			assignedInput:      nil,
			expectedCanViewAll: false,
			expectedRooms:      []string{},
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			rooms, canViewAll := resolveAdvisorRoomScope(tc.user, allRooms, tc.assignedInput)
			if canViewAll != tc.expectedCanViewAll {
				t.Fatalf("expected canViewAll=%v, got %v", tc.expectedCanViewAll, canViewAll)
			}
			if rooms == nil {
				t.Fatalf("expected non-nil rooms slice, got nil")
			}
			if len(rooms) != len(tc.expectedRooms) {
				t.Fatalf("expected %d rooms, got %d (%v)", len(tc.expectedRooms), len(rooms), rooms)
			}
			for i := range rooms {
				if rooms[i] != tc.expectedRooms[i] {
					t.Fatalf("room[%d]: expected %s, got %s", i, tc.expectedRooms[i], rooms[i])
				}
			}
		})
	}
}

func TestCanAccessAdvisorRoom(t *testing.T) {
	advisors := []models.RoomAdvisor{
		{UserID: "adv-1", RoomID: "5.3", AdvisorOrder: 1},
		{UserID: "adv-2", RoomID: "5.3", AdvisorOrder: 2},
	}

	testCases := []struct {
		name     string
		user     *models.User
		expected bool
	}{
		{"nil user denied", nil, false},
		{"SUPER_ADMIN allowed", &models.User{ID: "sa-1", Role: "SUPER_ADMIN"}, true},
		{"ADMIN allowed", &models.User{ID: "adm-1", Role: "ADMIN"}, true},
		{"ACADEMIC allowed", &models.User{ID: "aca-1", Role: "ACADEMIC"}, true},
		{"assigned teacher allowed", &models.User{ID: "adv-1", Role: "TEACHER"}, true},
		{"assigned advisor allowed", &models.User{ID: "adv-2", Role: "ADVISOR"}, true},
		{"unassigned teacher denied", &models.User{ID: "t-99", Role: "TEACHER"}, false},
		{"unassigned advisor denied", &models.User{ID: "adv-99", Role: "ADVISOR"}, false},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			got := canAccessAdvisorRoom(tc.user, advisors)
			if got != tc.expected {
				t.Fatalf("expected %v, got %v", tc.expected, got)
			}
		})
	}
}
