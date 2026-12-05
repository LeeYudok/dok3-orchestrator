package board

// QueuePrerequisiteReasons reports current approval and dependency blockers
// without scheduling work or using an earlier scheduler evaluation.
func QueuePrerequisiteReasons(tasks []Task) map[string]string {
	byID := indexTasksByID(tasks)
	reasons := make(map[string]string)
	for _, task := range tasks {
		if task.State != "submitted" || task.Queue == nil {
			continue
		}
		if !task.Queue.Approved {
			reasons[task.TaskID] = ReasonAwaitingApproval
			continue
		}
		if reason, _ := evalDependencies(task.Queue.DependsOn, byID); reason != "" {
			reasons[task.TaskID] = reason
		}
	}
	return reasons
}
