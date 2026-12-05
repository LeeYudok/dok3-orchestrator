package monitor

import (
	"sort"
	"time"

	"github.com/LeeYudok/dok3orchestrator/internal/board"
)

const workBoardPageSize = 6

// WorkBoard groups all tasks for the v1 operator dashboard.
type WorkBoard struct {
	Sections     map[string]WorkSection `json:"sections"`
	QueueCounts  map[string]int         `json:"queue_counts"`
	Stale        int                    `json:"stale"`
	HistoryTotal int                    `json:"history_total"`
}

// WorkSection contains a page of tasks and the full count before pagination.
type WorkSection struct {
	Total int        `json:"total"`
	Page  int        `json:"page"`
	Pages int        `json:"pages"`
	Tasks []WorkTask `json:"tasks"`
}

// WorkTask adds a queue classification to the safe task representation.
type WorkTask struct {
	Task
	QueueStatus string `json:"queue_status,omitempty"`
	Stale       bool   `json:"stale,omitempty"`
}

func buildWorkBoard(tasks []board.Task, now time.Time, staleAfter time.Duration) *WorkBoard {
	out := &WorkBoard{
		Sections:    make(map[string]WorkSection, 5),
		QueueCounts: make(map[string]int, 5),
	}
	prerequisites := board.QueuePrerequisiteBlockers(tasks)
	queuedAt := make(map[string]float64)
	for _, task := range tasks {
		item := WorkTask{Task: buildTask(task)}
		section := workSection(task.State)
		if section == "progress" && task.UpdatedAt > 0 && now.Sub(secondsTime(task.UpdatedAt)) > staleAfter {
			item.Stale = true
			out.Stale++
		}
		if section == "queue" {
			queuedAt[task.TaskID] = task.CreatedAt
			prerequisite := prerequisites[task.TaskID]
			item.QueueStatus = queueStatus(task, prerequisite.Reason)
			out.QueueCounts[item.QueueStatus]++
			switch item.QueueStatus {
			case "ready", "manual":
				item.BlockedReason, item.BlockedDetail = "", ""
			case "approval", "dependency":
				item.BlockedReason, item.BlockedDetail = prerequisite.Reason, prerequisite.Detail
			}
		}
		group := out.Sections[section]
		group.Tasks = append(group.Tasks, item)
		group.Total++
		out.Sections[section] = group
	}
	queued := out.Sections["queue"].Tasks
	sort.SliceStable(queued, func(i, j int) bool {
		return queuedAt[queued[i].TaskID] < queuedAt[queued[j].TaskID]
	})
	return out
}

func workSection(state string) string {
	switch state {
	case "working":
		return "progress"
	case "failed", "rejected":
		return "failed"
	case "submitted":
		return "queue"
	case "completed", "canceled":
		return "done"
	default:
		return "attention"
	}
}

func queueStatus(task board.Task, prerequisite string) string {
	if task.Queue == nil || task.Job != nil || task.Queue.DispatchCount > 0 {
		return "manual"
	}
	switch prerequisite {
	case board.ReasonAwaitingApproval:
		return "approval"
	case board.ReasonWaitingDependency, board.ReasonDependencyBlocked:
		return "dependency"
	}
	switch task.Queue.BlockedReason {
	case "", board.ReasonAwaitingApproval, board.ReasonWaitingDependency, board.ReasonDependencyBlocked:
		return "ready"
	default:
		return "blocked"
	}
}

// Page applies queue and history filters without changing cached tasks or totals.
func (b *WorkBoard) Page(pages map[string]int, queueFilter, historyFilter string) *WorkBoard {
	out := &WorkBoard{
		Sections: make(map[string]WorkSection, 5), QueueCounts: b.QueueCounts,
		Stale: b.Stale, HistoryTotal: b.Sections["done"].Total,
	}
	for _, key := range []string{"progress", "attention", "failed", "queue", "done"} {
		tasks := b.Sections[key].Tasks
		switch {
		case key == "queue" && queueFilter != "":
			tasks = filterWorkTasks(tasks, queueFilter, func(task WorkTask) string { return task.QueueStatus })
		case key == "done" && historyFilter != "":
			tasks = filterWorkTasks(tasks, historyFilter, func(task WorkTask) string { return task.State })
		}
		total := len(tasks)
		last := max(1, (total+workBoardPageSize-1)/workBoardPageSize)
		page := min(max(pages[key], 1), last)
		start := (page - 1) * workBoardPageSize
		out.Sections[key] = WorkSection{
			Total: total,
			Page:  page,
			Pages: last,
			Tasks: append([]WorkTask{}, tasks[start:min(start+workBoardPageSize, total)]...),
		}
	}
	return out
}

func filterWorkTasks(tasks []WorkTask, filter string, value func(WorkTask) string) []WorkTask {
	var results []WorkTask
	for _, task := range tasks {
		if value(task) == filter {
			results = append(results, task)
		}
	}
	return results
}
