package a2a

import (
	"bytes"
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

	for _, path := range []string{"/", "/ui", "/v1/ui", "/v4/ui"} {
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
		for _, v1Only := range []string{`id="v1Insights"`, `id="workSummary"`, "window.monitorV1 =", "window.monitorWorkBoard ="} {
			if strings.Contains(body, v1Only) != (path != "/v4/ui") {
				t.Fatalf("GET %s unexpected v1 feature %q", path, v1Only)
			}
		}
		version := "v1"
		if path == "/v4/ui" {
			version = "v4"
		}
		if !strings.Contains(body, `aria-current="page">`+version+"<") {
			t.Fatalf("GET %s missing active version %s", path, version)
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

func TestV4UIHasNoEmojiOrExternalURLs(t *testing.T) {
	rec := httptest.NewRecorder()
	serveUIV4(rec, httptest.NewRequest(http.MethodGet, "/v4/ui", nil))
	html := rec.Body.String()
	for name, pattern := range map[string]string{
		"emoji":        `[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]`,
		"external URL": `(?i)https?://`,
	} {
		matches := regexp.MustCompile(pattern).FindAllStringIndex(html, -1)
		if len(matches) != 0 {
			t.Errorf("v4 HTML contains %d forbidden %s occurrence(s), first at byte %d", len(matches), name, matches[0][0])
		}
	}
	for _, want := range []string{`class="sprite"`, `id="endFilter"`, `id="showMore"`, `id="cancelPanel"`, "window.monitorFormat"} {
		if !strings.Contains(html, want) {
			t.Errorf("v4 HTML is missing %q", want)
		}
	}
	if strings.Contains(html, "confirm(") {
		t.Error("v4 must confirm destructive actions with inline UI, not window.confirm")
	}
}

// v4 화면 스크립트가 300줄 규칙과 멈춤 계산 일관성을 지키는지 본다.
func TestV4ScriptSizeAndStaleSource(t *testing.T) {
	if lines := bytes.Count(uiV4Script, []byte("\n")) + 1; lines > 300 {
		t.Errorf("ui_monitor.js has %d lines, want <= 300", lines)
	}
	script := string(uiV4Script)
	if !strings.Contains(script, "F.staleCount(tasks, snapshot)") {
		t.Error("상단 멈춤 수가 작업별 계산값이 아니라 풀 집계를 쓰고 있다")
	}
	for _, line := range strings.Split(script, "\n") {
		code := strings.TrimSpace(line)
		if strings.HasPrefix(code, "//") {
			continue
		}
		if strings.Contains(code, "pool.stale") {
			t.Errorf("ui_monitor.js 가 pool.stale 을 직접 표시하고 있다: %q", code)
		}
	}
	if !strings.Contains(string(uiV4Format), "function isStale(") {
		t.Error("멈춤 판정은 ui_v4_format.js 한 곳에 있어야 한다")
	}
}

// v4 개선이 v1 화면(/·/ui·/v1/ui)을 바꾸지 않았는지 본다.
func TestV4ChangesDoNotLeakIntoV1(t *testing.T) {
	page := func(path string) string {
		rec := httptest.NewRecorder()
		withPublicUI(http.NotFoundHandler()).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec.Body.String()
	}
	v1 := page("/v1/ui")
	v4 := page("/v4/ui")
	for _, marker := range []string{`class="sprite"`, `id="cancelPanel"`, "window.monitorFormat"} {
		if strings.Contains(v1, marker) {
			t.Errorf("v1 화면에 v4 전용 요소 %q 가 들어갔다", marker)
		}
		if !strings.Contains(v4, marker) {
			t.Errorf("v4 화면에 %q 가 없다", marker)
		}
	}
	if !strings.Contains(v1, `id="v1Insights"`) {
		t.Error("v1 화면에서 v1 전용 섹션이 사라졌다")
	}
	if strings.Contains(v4, `id="v1Insights"`) {
		t.Error("v4 화면에 v1 전용 섹션이 들어갔다")
	}
	if !strings.Contains(v1, "표시된 대기·진행 작업 취소") {
		t.Error("v1 화면의 취소 버튼 문구가 바뀌었다(공용 자산 침범)")
	}
}
