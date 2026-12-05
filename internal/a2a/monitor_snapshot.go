package a2a

import (
	"net/http"
	"strconv"
	"time"

	"github.com/LeeYudok/dok3orchestrator/internal/dispatch"
	"github.com/LeeYudok/dok3orchestrator/internal/monitor"
)

func readMonitorSnapshot(d *dispatch.Dispatcher, r *http.Request, standard, workBoard *monitorCache) (monitor.Snapshot, error) {
	query := r.URL.Query()
	if query.Get("view") != "v1" {
		return standard.capture(d, time.Now())
	}
	snapshot, err := workBoard.capture(d, time.Now())
	if err != nil {
		return snapshot, err
	}
	pages := make(map[string]int, 5)
	for _, key := range []string{"progress", "attention", "failed", "queue", "done"} {
		pages[key], _ = strconv.Atoi(query.Get("page_" + key))
	}
	snapshot.WorkBoard = snapshot.WorkBoard.Page(pages, query.Get("queue"), query.Get("history"))
	return snapshot, nil
}
