package a2a

import (
	"bytes"
	_ "embed"
	"net/http"
)

//go:embed ui.html
var uiV1Insights []byte

//go:embed ui_v1.css
var uiV1Style []byte

//go:embed ui_v1.js
var uiV1Script []byte

//go:embed ui_v2.html
var uiV2HTML []byte

//go:embed ui_v3.html
var uiV3HTML []byte

//go:embed ui_monitor.html
var uiMonitorTemplate []byte

//go:embed ui_monitor.css
var uiMonitorStyle []byte

//go:embed ui_monitor.js
var uiMonitorScript []byte

//go:embed ui_work_board.js
var uiWorkBoardScript []byte

//go:embed ui_monitor_detail.js
var uiMonitorDetails []byte

// v4 전용 자산. 공용 ui_monitor.* 는 v1 화면과 같이 쓰므로 건드리지 않고,
// /v4/ui 에서만 아래 자산으로 덮어쓴다.
//
//go:embed ui_v4.html
var uiV4Template []byte

//go:embed ui_v4.css
var uiV4Style []byte

//go:embed ui_v4.js
var uiV4Script []byte

//go:embed ui_v4_format.js
var uiV4Format []byte

//go:embed ui_v4_detail.js
var uiV4Details []byte

var (
	uiHTML   = assembleMonitor("v1", uiV1Insights, uiV1Style, uiV1Script)
	uiV4HTML = assembleV4()
)

// assembleV4 는 v4 전용 템플릿·스타일·스크립트로 화면을 고정한다.
func assembleV4() []byte {
	page := bytes.Replace(uiV4Template, []byte(`data-version="v4"`), []byte(`aria-current="page"`), 1)
	page = bytes.Replace(page, []byte("/* V4_STYLE */"), uiV4Style, 1)
	script := bytes.Join([][]byte{uiV4Format, uiV4Details, uiV4Script}, []byte("\n"))
	return bytes.Replace(page, []byte("/* V4_SCRIPT */"), script, 1)
}

func assembleMonitor(version string, extraHTML, extraStyle, extraScript []byte) []byte {
	page := bytes.Replace(uiMonitorTemplate, []byte("<!-- MONITOR_EXT -->"), extraHTML, 1)
	page = bytes.Replace(page, []byte(`data-version="`+version+`"`), []byte(`aria-current="page"`), 1)
	style := bytes.Join([][]byte{uiMonitorStyle, extraStyle}, []byte("\n"))
	script := bytes.Join([][]byte{extraScript, uiMonitorDetails, uiWorkBoardScript, uiMonitorScript}, []byte("\n"))
	page = bytes.Replace(page, []byte("/* MONITOR_STYLE */"), style, 1)
	return bytes.Replace(page, []byte("/* MONITOR_SCRIPT */"), script, 1)
}

func serveHTML(w http.ResponseWriter, r *http.Request, body []byte) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	_, _ = w.Write(body)
}

func serveUI(w http.ResponseWriter, r *http.Request) {
	serveHTML(w, r, uiHTML)
}

func serveUIV2(w http.ResponseWriter, r *http.Request) {
	serveHTML(w, r, uiV2HTML)
}

func serveUIV3(w http.ResponseWriter, r *http.Request) {
	serveHTML(w, r, uiV3HTML)
}

func serveUIV4(w http.ResponseWriter, r *http.Request) {
	serveHTML(w, r, uiV4HTML)
}

// withPublicUI 는 GET/HEAD /, /ui, /v1/ui~ /v4/ui 경로에 토큰 없이 정적 대시보드 HTML 을 제공한다.
// 보드 데이터(/monitor/snapshot, /a2a)는 여전히 RequireToken 뒤에서 보호된다.
func withPublicUI(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			switch r.URL.Path {
			case "/", "/ui", "/v1/ui":
				serveUI(w, r)
				return
			case "/v2/ui":
				serveUIV2(w, r)
				return
			case "/v3/ui":
				serveUIV3(w, r)
				return
			case "/v4/ui":
				serveUIV4(w, r)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
