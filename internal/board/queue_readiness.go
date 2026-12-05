package board

// QueueBlocker describes an unmet prerequisite for automatic assignment.
type QueueBlocker struct {
	Reason string
	Detail string
}

// QueuePrerequisiteBlockers reports current approval and dependency blockers
// without scheduling work or using an earlier scheduler evaluation.
func QueuePrerequisiteBlockers(tasks []Task) map[string]QueueBlocker {
	byID := indexTasksByID(tasks)
	blockers := make(map[string]QueueBlocker)
	for _, task := range tasks {
		if task.State != "submitted" || task.Queue == nil {
			continue
		}
		if !task.Queue.Approved {
			blockers[task.TaskID] = QueueBlocker{ReasonAwaitingApproval, "사용자 승인 대기 중"}
			continue
		}
		if reason, detail := evalDependencies(task.Queue.DependsOn, byID); reason != "" {
			blockers[task.TaskID] = QueueBlocker{reason, detail}
		}
	}
	return blockers
}
