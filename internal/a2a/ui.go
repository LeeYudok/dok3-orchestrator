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

//go:embed ui_monitor_detail.js
var uiMonitorDetails []byte

//go:embed ui_monitor_format.js
var uiMonitorFormat []byte

var (
	uiHTML   = assembleMonitor("v1", uiV1Insights, uiV1Style, uiV1Script)
	uiV4HTML = assembleMonitor("v4", nil, nil, nil)
)

func assembleMonitor(version string, extraHTML, extraStyle, extraScript []byte) []byte {
	page := bytes.Replace(uiMonitorTemplate, []byte("<!-- MONITOR_EXT -->"), extraHTML, 1)
	page = bytes.Replace(page, []byte(`data-version="`+version+`"`), []byte(`aria-current="page"`), 1)
	style := bytes.Join([][]byte{uiMonitorStyle, extraStyle}, []byte("\n"))
	script := bytes.Join([][]byte{extraScript, uiMonitorFormat, uiMonitorDetails, uiMonitorScript}, []byte("\n"))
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
