package a2a

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/LeeYudok/dok3orchestrator/internal/board"
	"github.com/LeeYudok/dok3orchestrator/internal/dispatch"
)

func TestPublicUIAndTokenProtection(t *testing.T) {
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("protected"))
	})
	h := withHealthz(withPublicUI(RequireToken("secret-token", inner)))

	for _, path := range []string{"/", "/ui", "/v1/ui"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status = %d, want 200", path, rec.Code)
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
			t.Fatalf("GET %s Content-Type = %q, want text/html", path, ct)
		}
		if !strings.Contains(rec.Body.String(), "dok3orchestrator") {
			t.Fatalf("GET %s body missing dok3orchestrator", path)
		}
		body := rec.Body.String()
		for _, asset := range []string{"function renderSnapshot()", "function monitorDetailMarkup("} {
			if !strings.Contains(body, asset) {
				t.Fatalf("GET %s missing embedded asset %q", path, asset)
			}
		}
		for _, marker := range []string{`id="v1Insights"`, `id="workSummary"`, `aria-current="page">v1<`, `id="cancelDialog"`, `id="markdownDialog"`} {
			if !strings.Contains(body, marker) {
				t.Fatalf("GET %s missing v1 feature %q", path, marker)
			}
		}
	}

	req := httptest.NewRequest(http.MethodGet, "/monitor/snapshot", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("GET /monitor/snapshot without token = %d, want 401", rec.Code)
	}

	req = httptest.NewRequest(http.MethodGet, "/monitor/snapshot", nil)
	req.Header.Set("Authorization", "Bearer secret-token")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /monitor/snapshot with token = %d, want 200", rec.Code)
	}
}

func TestMonitorCancellationChecksCurrentTaskState(t *testing.T) {
	store := board.New(filepath.Join(t.TempDir(), "board.json"))
	handler := NewMux(&dispatch.Dispatcher{Board: store})
	for _, tc := range []struct {
		state, wantState string
		status           int
	}{
		{"submitted", "canceled", http.StatusOK},
		{"working", "canceled", http.StatusOK},
		{"completed", "completed", http.StatusBadRequest},
	} {
		t.Run(tc.state, func(t *testing.T) {
			task, err := store.UpsertTask("user", "codex", "example", tc.state, "", "")
			if err != nil {
				t.Fatal(err)
			}
			body := `{"jsonrpc":"2.0","id":1,"method":"a2a_task_status","params":{"task_id":"` + task.TaskID + `","state":"canceled","active_only":true}}`
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/a2a", strings.NewReader(body)))
			if rec.Code != tc.status {
				t.Fatalf("HTTP status = %d, want %d: %s", rec.Code, tc.status, rec.Body)
			}
			got, err := store.GetTask(task.TaskID)
			if err != nil || got.State != tc.wantState {
				t.Fatalf("task state = %q, %v; want %q", got.State, err, tc.wantState)
			}
		})
	}
}

func TestV1MonitorAssetsAndRemovedV4Route(t *testing.T) {
	handler := withPublicUI(NewMux(&dispatch.Dispatcher{}))
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(method, "/v4/ui", nil))
		if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" {
			t.Fatalf("%s removed monitor route = %d, location %q", method, rec.Code, rec.Header().Get("Location"))
		}
	}

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/ui", nil))
	html := rec.Body.String()
	for name, pattern := range map[string]string{
		"emoji":        `[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]`,
		"external URL": `(?i)https?://`,
	} {
		if regexp.MustCompile(pattern).Match(uiMonitorTemplate) {
			t.Errorf("v1 HTML contains forbidden %s", name)
		}
	}
	if strings.Contains(html, "/v4/ui") || strings.Contains(string(uiMonitorScript), "confirm(") {
		t.Error("v1 retains a removed menu entry or a native confirmation prompt")
	}
}
