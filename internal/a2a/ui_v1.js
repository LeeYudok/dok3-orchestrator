window.monitorV1 = (() => {
  const $ = (id) => document.getElementById(id);
  let current;
  let markup = {};
  const leaseLabels = { active: "활성", expired: "만료", revoked: "박탈", handed_off: "인계됨" };

  function duration(ms) {
    const seconds = Math.round(Math.max(0, ms) / 1000);
    const minutes = Math.floor(seconds / 60);
    return minutes > 0 ? `${minutes}분 ${seconds % 60}초` : `${seconds}초`;
  }

  function update(id, html, selectedId) {
    const root = $(id);
    if (markup[id] !== html) {
      const focused = root.contains(document.activeElement) ? document.activeElement.dataset.id : "";
      root.innerHTML = markup[id] = html;
      if (focused) [...root.querySelectorAll("button")].find((button) => button.dataset.id === focused)?.focus({ preventScroll: true });
    }
    for (const button of root.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.id === selectedId));
    }
  }

  function timeline(tasks, generatedAt, { esc, label, tone, time }) {
    const now = Date.parse(generatedAt) || Date.now();
    const entries = tasks.map((task) => {
      const start = Date.parse(task.created_at) || Date.parse(task.updated_at) || now;
      const end = task.state === "working" ? now : Date.parse(task.updated_at) || start;
      return { task, start, end: Math.max(start, end) };
    });
    const start = Math.min(...entries.map((entry) => entry.start));
    const end = Math.max(start + 1000, ...entries.map((entry) => entry.end));
    const span = end - start;
    $("v1TimeRange").textContent = entries.length ? `${time(start)}–${time(end)}` : "";
    return entries.map(({ task, start: from, end: to }) => {
      const left = Math.min(98, ((from - start) / span) * 100);
      const width = Math.max(2, ((to - from) / span) * 100);
      return `<button type="button" class="v1-timeline-row" data-task-view="v1Timeline" data-id="${esc(task.task_id)}" aria-pressed="false">
        <span><strong>${esc(task.assignee || "미배정")}</strong><br><span class="mono muted">${esc(task.task_id)}</span>
          <span class="${tone(task.state)}">${esc(label(task.state))}</span></span>
        <span class="v1-track" aria-hidden="true"><span class="v1-bar ${tone(task.state)}" style="left:${left}%;width:${width}%"></span></span>
        <span class="mono muted">${duration(to - from)}</span>
      </button>`;
    }).join("");
  }

  function render(snapshot, selectedId, format) {
    current = snapshot ? { snapshot, selectedId, format } : undefined;
    $("v1Insights").hidden = !current;
    if (!current) {
      $("v1Workers").textContent = $("v1Timeline").textContent = $("v1Leader").textContent = "";
      markup = {};
      return;
    }
    const { esc, label, tone } = format;
    const tasks = snapshot.tasks || [];
    const filter = $("v1StateFilter").value;
    const matching = filter ? tasks.filter((task) => task.state === filter) : tasks;
    const visible = matching.slice(0, 8);
    const completed = tasks.filter((task) => task.state === "completed").length;
    const { leader, status } = snapshot.coordinator || {};
    $("v1Leader").textContent = leader ? [leader, leaseLabels[status]].filter(Boolean).join(" · ") : "지휘자 공석";
    $("v1Progress").textContent = `최근 완료 ${completed}/${tasks.length} · 표시 ${visible.length}/${matching.length}`;

    const nodes = visible.map((task) => `<div class="v1-branch">
      <button type="button" class="v1-worker" data-task-view="v1Workers" data-id="${esc(task.task_id)}" aria-pressed="false">
        <strong>${esc(task.assignee || "미배정")}</strong>
        <span class="task-state ${tone(task.state)}">${esc(label(task.state))}</span>
        <span class="mono muted">${esc(task.task_id)}</span>
      </button>
    </div>`).join("");
    const empty = '<p class="empty">이 상태의 작업이 없습니다.</p>';
    update("v1Workers", nodes || empty, selectedId);
    update("v1Timeline", timeline(visible, snapshot.generated_at, format) || empty, selectedId);
  }

  function messages(job, items, { esc, time }) {
    const evidence = job.verdict_evidence || job.evidence;
    return `${job.verdict ? `<p>판정 <strong>${esc(job.verdict)}</strong></p>` : ""}
      ${evidence ? `<section><h3>검증 근거</h3><pre>${esc(evidence)}</pre></section>` : ""}
      <details class="v1-messages">
        <summary>전체 메시지 <span class="muted mono">${items.length}</span></summary>
        ${items.map((message) => `<section class="v1-message">
          <p class="muted mono">${esc(message.from_agent || message.from || "—")} → ${esc(message.to_agent || message.to || "—")}
            · ${esc(message.intent || "메시지")} · ${esc(time(message.created_at))}</p>
          <pre>${esc(message.content || message.body || "")}</pre>
        </section>`).join("") || '<p class="empty">기록된 메시지가 없습니다.</p>'}
      </details>`;
  }

  $("v1StateFilter").addEventListener("change", () => {
    if (current) render(current.snapshot, current.selectedId, current.format);
  });

  return { render, messages, leaseLabel: (status) => leaseLabels[status] || "" };
})();
