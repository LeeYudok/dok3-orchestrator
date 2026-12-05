function monitorDetailMarkup(result, taskId, { esc, label, canCancel, time, fullTime }, v1) {
  const task = result.task || result;
  const job = task.job || {};
  const messages = result.messages || task.messages || [];
  const reply = [...messages].reverse().find((message) => message.intent === "reply")
    || (messages.length > 1 ? messages.at(-1) : null);
  const block = (title, value) => value ? `<section><h3>${title}</h3><pre>${esc(value)}</pre></section>` : "";
  const handoffs = (job.handoffs || []).map((h) => `${h.from} → ${h.to}${h.reason ? ` (${h.reason})` : ""}`);
  return `<div class="detail-content">
    <div><h3>${esc(task.title || taskId)}</h3>
      <p class="muted">${esc([task.assignee, label(task.state), job.session_name || task.session_name, job.phase].filter(Boolean).join(" · "))}</p>
      <p class="muted mono">${esc(`등록 ${fullTime(task.created_at)} · 갱신 ${fullTime(task.updated_at)}`)}</p>
      ${job.attempts != null ? `<p class="muted">시도 ${esc(job.attempts)} / ${esc(job.max_attempts ?? "—")}</p>` : ""}
    </div>
    ${job.prompt ? window.monitorMarkdown.taskPrompt(job.prompt, esc) : ""}
    ${block("인계 이력", handoffs.join("\n"))}
    ${block("대체 에이전트", (job.fallback || []).join(" → "))}
    ${block("최근 오류", job.last_error)}
    ${block("완료 보고", reply?.content || reply?.body)}
    ${v1?.messages(job, messages, { esc, time }) || ""}
    ${canCancel(task) ? '<button class="danger" id="cancelOneBtn" type="button">이 작업 취소</button>' : ""}
  </div>`;
}
