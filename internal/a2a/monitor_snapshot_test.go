package a2a

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/LeeYudok/dok3orchestrator/internal/board"
	"github.com/LeeYudok/dok3orchestrator/internal/dispatch"
)

func TestWorkBoardSnapshotIsOptInAndProtected(t *testing.T) {
	t.Setenv("A2A_AGENTS_FILE", filepath.Join(t.TempDir(), "agents.json"))
	store := board.New(filepath.Join(t.TempDir(), "board.json"))
	if _, err := store.UpsertTask("user", "codex", "private detail", "submitted", "", ""); err != nil {
		t.Fatal(err)
	}
	handler := RequireToken("test-token", NewMux(&dispatch.Dispatcher{Board: store}))
	for _, tc := range []struct {
		query     string
		token     bool
		status    int
		workBoard bool
	}{
		{"?view=v1", false, http.StatusUnauthorized, false},
		{"", true, http.StatusOK, false},
		{"?view=v1&queue=manual", true, http.StatusOK, true},
		{"", true, http.StatusOK, false},
	} {
		req := httptest.NewRequest(http.MethodGet, "/monitor/snapshot"+tc.query, nil)
		if tc.token {
			req.Header.Set("Authorization", "Bearer "+"test-token")
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		body := rec.Body.String()
		if rec.Code != tc.status || strings.Contains(body, `"work_board"`) != tc.workBoard ||
			strings.Contains(body, "private detail") {
			t.Fatalf("query %q returned %d: %s", tc.query, rec.Code, body)
		}
	}
}
