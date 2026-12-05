// ui_monitor_format.js — v4 모니터의 표시 형식(라벨·시각·경과·배지·카드)을 모은다.
// 스냅샷에 의존하지 않도록 멈춤 여부는 호출자가 넘긴다.
window.monitorFormat = (() => {
  const labels = {
    working: "진행 중", submitted: "대기", completed: "완료", failed: "실패",
    canceled: "취소", "input-required": "확인 필요", rejected: "거절",
    idle: "대기 중", waiting: "대기 중", stale: "멈춤", offline: "오프라인",
    limited: "사용 제한", unknown: "가용성 미확인", error: "오류",
  };
  const tones = {
    working: "status-progress", failed: "status-failed", error: "status-failed",
    rejected: "status-failed", stale: "status-warning", limited: "status-warning",
    "input-required": "status-warning", offline: "status-failed",
    completed: "status-done", canceled: "status-done",
  };
  const stateIcons = { stale: "warning", failed: "cross", rejected: "cross", completed: "check", canceled: "cross" };
  const ENDED = ["completed", "failed", "canceled", "rejected"];
  const endedFilters = { all: ENDED, completed: ["completed"], failed: ["failed"], canceled: ["canceled"] };
  const pad = (value) => String(value).padStart(2, "0");

  const label = (value) => labels[value] || value || "미확인";
  const tone = (value) => tones[value] || "muted";
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const canCancel = (task) => task.state === "working" || task.state === "submitted";

  // 시각은 브라우저 로컬 기준 YYYY-MM-DD HH:MM:SS 로 통일한다.
  function time(value) {
    const date = new Date(typeof value === "number" && value < 1e12 ? value * 1000 : value);
    if (!value || Number.isNaN(date.valueOf())) return "—";
    return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
      `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function elapsedLabel(value) {
    const start = Date.parse(value);
    if (!Number.isFinite(start)) return "—";
    const minutes = Math.max(0, Math.floor((Date.now() - start) / 60_000));
    if (minutes >= 1440) return `${Math.floor(minutes / 1440)}일째`;
    if (minutes >= 60) return `${Math.floor(minutes / 60)}시간째`;
    if (minutes >= 1) return `${minutes}분째`;
    return "방금";
  }
  const ageSpan = (value, stale) =>
    `<span class="task-age mono${stale ? " status-warning" : ""}" data-elapsed="${esc(value)}">${elapsedLabel(value)}</span>`;

  function badge(state, stale) {
    const toneName = stale ? "status-warning" : tone(state);
    const iconName = stale ? stateIcons.stale : stateIcons[state];
    return `<span class="badge ${toneName}">${iconName ? icon(iconName) : ""}${esc(stale ? label("stale") : label(state))}</span>`;
  }

  function taskButton(task, stale) {
    const stamp = stale ? task.updated_at : task.created_at || task.updated_at;
    const meta = [task.issue_ref, task.task_id].filter(Boolean).join(" · ");
    const age = canCancel(task) || stale
      ? ageSpan(stamp, stale)
      : `<span class="task-age mono">${esc(time(task.updated_at))}</span>`;
    return `<button class="task${stale ? " is-stale" : ""}" type="button" data-task-view="taskLanes" data-id="${esc(task.task_id)}"
        aria-pressed="false" title="등록 ${esc(time(task.created_at))} · 갱신 ${esc(time(task.updated_at))}">
      <span class="task-top"><strong>${esc(task.assignee || "미배정")}</strong>${badge(task.state, stale)}</span>
      <span class="task-meta mono">${esc(meta)}</span>
      <span>${age}</span>
    </button>`;
  }

  // 캡처 시점 기준 멈춤 판정. stale_after_seconds 가 없거나 0 이면 300초를 쓴다.
  function isStale(task, snapshot) {
    if (!snapshot || task.state !== "working") return false;
    const limit = Number(snapshot.stale_after_seconds) > 0 ? Number(snapshot.stale_after_seconds) : 300;
    const updated = Date.parse(task.updated_at);
    const now = Date.parse(snapshot.generated_at) || Date.now();
    return Number.isFinite(updated) && now - updated > limit * 1000;
  }
  const staleCount = (tasks, snapshot) => tasks.filter((task) => isStale(task, snapshot)).length;

  // 지휘자 리스 상태 문구. 만료 시각이 없으면 상태 이름만 쓴다.
  function leaseText(coordinator = {}) {
    const lease = { active: "유효", expired: "만료", revoked: "박탈", handed_off: "이양", vacant: "공석" };
    if (!coordinator.lease_until) return lease[coordinator.status] || "";
    return [lease[coordinator.status] || "—", `임기 ${coordinator.term ?? "—"}`, `만료 ${time(coordinator.lease_until)}`].join(" · ");
  }

  function agentRow(agent) {
    const state = agent.state === "idle" && agent.availability !== "available" ? agent.availability : agent.state;
    const meta = [agent.role, agent.model || agent.family, agent.current_task_id].filter(Boolean).join(" · ");
    return `<div class="agent">
      <strong>${esc(agent.name || agent.id)}</strong>
      <span class="agent-meta">${esc(meta)}</span>
      <span class="agent-status ${tone(state)}">${esc(label(state))}</span>
    </div>`;
  }

  return { ENDED, endedFilters, label, tone, esc, canCancel, time, elapsedLabel, ageSpan, badge, taskButton, leaseText, agentRow, isStale, staleCount };
})();
