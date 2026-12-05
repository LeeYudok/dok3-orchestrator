package monitor

import (
	"fmt"
	"testing"
	"time"

	"github.com/LeeYudok/dok3orchestrator/internal/board"
)

func TestWorkBoardCountsPastSnapshotCapAndPagesOldestFirst(t *testing.T) {
	var tasks []board.Task
	for i := 179; i >= 0; i-- {
		tasks = append(tasks, board.Task{
			State: "submitted", TaskID: fmt.Sprintf("queued-%03d", i),
			CreatedAt: 20 + float64(i), UpdatedAt: 220 + float64(i),
		})
	}
	for i := range 60 {
		tasks = append(tasks, board.Task{
			State: "completed", TaskID: fmt.Sprintf("finished-%03d", i), UpdatedAt: 500 + float64(i),
		})
	}
	snapshot := build(board.Snapshot{Tasks: tasks}, nil, time.Now(), 0, true)
	if len(snapshot.Tasks) != 50 || snapshot.Tasks[0].State != "completed" {
		t.Fatalf("recent snapshot = %d tasks", len(snapshot.Tasks))
	}
	first := snapshot.WorkBoard.Page(nil, "")
	queue := first.Sections["queue"]
	if queue.Total != 180 || queue.Pages != 30 || len(queue.Tasks) != 6 || queue.Tasks[0].TaskID != "queued-000" {
		t.Fatalf("first queue page = %+v", queue)
	}
	if first.QueueCounts["manual"] != 180 || first.Sections["done"].Total != 60 {
		t.Fatalf("full counts = %+v / %+v", first.QueueCounts, first.Sections["done"])
	}
	last := snapshot.WorkBoard.Page(map[string]int{"queue": 1_000_000}, "").Sections["queue"]
	if last.Page != 30 || last.Tasks[5].TaskID != "queued-179" {
		t.Fatalf("last queue page = %+v", last)
	}
}

func TestWorkBoardQueueReadinessUsesCurrentPrerequisites(t *testing.T) {
	tasks := []board.Task{
		{TaskID: "work", State: "working"},
		{TaskID: "dependency", State: "failed"},
		{TaskID: "done", State: "completed"},
		{TaskID: "ready", State: "submitted", Queue: &board.TaskQueue{
			Approved: true, DependsOn: []string{"done"}, BlockedReason: board.ReasonWaitingDependency, BlockedDetail: "previous wait",
		}},
		{TaskID: "approval", State: "submitted", Queue: &board.TaskQueue{}},
		{TaskID: "dependent", State: "submitted", Queue: &board.TaskQueue{
			Approved: true, DependsOn: []string{"dependency"}, BlockedReason: board.ReasonPoolFull, BlockedDetail: "old pool detail",
		}},
		{TaskID: "capacity", State: "submitted", Queue: &board.TaskQueue{Approved: true, BlockedReason: board.ReasonPoolFull}},
		{TaskID: "manual", State: "submitted"},
	}
	full := buildWorkBoard(tasks)
	for _, key := range []string{"ready", "approval", "dependency", "blocked", "manual"} {
		if full.QueueCounts[key] != 1 {
			t.Errorf("queue counts = %+v", full.QueueCounts)
		}
	}
	ready := full.Page(nil, "ready").Sections["queue"].Tasks[0]
	if ready.BlockedReason != "" || ready.BlockedDetail != "" {
		t.Fatalf("ready task has stale blocker: %+v", ready)
	}
	filtered := full.Page(nil, "dependency")
	queue := filtered.Sections["queue"]
	if queue.Total != 1 || queue.Tasks[0].BlockedReason != board.ReasonDependencyBlocked ||
		queue.Tasks[0].BlockedDetail != "선행 작업 dependency 종료(failed)" || filtered.Sections["progress"].Total != 1 || filtered.QueueCounts["ready"] != 1 {
		t.Fatalf("filtered board = %+v", filtered)
	}
}
