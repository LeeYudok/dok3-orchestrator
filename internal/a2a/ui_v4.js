(() => {
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = "dok3_a2a_token";
  const PAGE_SIZE = 20;
  const labels = {
    submitted: "대기", working: "진행 중", completed: "완료", failed: "실패",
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
  let snapshot;
  let selectedId = "";
  let displayedDetail = "";
  let snapshotRequest;
  let detailRequest;
  let endedLimit = PAGE_SIZE;
  let pendingCancel = [];
  let cancelTrigger;
  let canceling = false;
  const logs = [];

  const label = (value) => labels[value] || value || "미확인";
  const tone = (value) => tones[value] || "muted";
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const canCancel = (task) => task.state === "working" || task.state === "submitted";
  const currentTasks = () => snapshot?.tasks || [];
  const carried = (task) => canCancel(task);
  const pad = (value) => String(value).padStart(2, "0");

  function localTime(value) {
    const date = new Date(value);
    if (!value || !Number.isFinite(date.getTime())) return "—";
    return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
      `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function elapsedLabel(value) {
    const start = Date.parse(value);
    if (!Number.isFinite(start)) return "—";
    const minutes = Math.max(0, Math.floor((Date.now() - start) / 60_000));
    if (minutes >= 60 * 24) return `${Math.floor(minutes / 1440)}일째`;
    if (minutes >= 60) return `${Math.floor(minutes / 60)}시간째`;
    if (minutes >= 1) return `${minutes}분째`;
    return "방금";
  }
  const elapsedSpan = (value) =>
    `<span class="mono task-age" data-elapsed="${esc(value)}">${elapsedLabel(value)}</span>`;

  function isStale(task) {
    if (!snapshot || task.state !== "working") return false;
    const limit = Number(snapshot.stale_after_seconds) > 0 ? Number(snapshot.stale_after_seconds) : 300;
    const updated = Date.parse(task.updated_at);
    const now = Date.parse(snapshot.generated_at) || Date.now();
    return Number.isFinite(updated) && now - updated > limit * 1000;
  }

  function authHeaders() {
    const token = localStorage.getItem(TOKEN_KEY);
    return token ? { Authorization: "Bearer " + token } : {};
  }

  function showToken(show) {
    $("tokenBar").hidden = !show;
    $("tokenToggleBtn").setAttribute("aria-expanded", String(show));
  }

  function showError(message = "") {
    $("errorBanner").textContent = message;
    $("errorBanner").hidden = !message;
  }

  function setConnection(state, text) {
    const indicator = $("connection");
    indicator.dataset.state = state;
    if (indicator.textContent !== text) indicator.textContent = text;
  }

  function pushLog(message) {
    logs.unshift([localTime(Date.now()), message]);
    if (logs.length > 40) logs.pop();
    $("logCount").textContent = logs.length + "건";
    $("logBox").innerHTML = logs.map(([when, text]) =>
      `<p><time class="muted mono">${esc(when)}</time> ${esc(text)}</p>`).join("");
  }

  function logChanges(next) {
    if (!snapshot) return;
    if (snapshot.coordinator?.leader !== next.coordinator?.leader) {
      pushLog(`지휘자 변경 · ${next.coordinator?.leader || "공석"}`);
    }
    const previous = new Map(currentTasks().map((task) => [task.task_id, task.state]));
    for (const task of next.tasks || []) {
      const state = previous.get(task.task_id);
      if (state && state !== task.state) {
        pushLog(`${task.task_id} · ${label(state)} → ${label(task.state)}`);
      }
    }
  }

  function clearDetails() {
    detailRequest?.abort();
    selectedId = displayedDetail = "";
    $("backToTask").hidden = true;
    $("detailBox").innerHTML = '<p class="empty">작업을 선택하면 상세 정보가 표시됩니다.</p>';
  }

  function clearSnapshot() {
    snapshot = undefined;
    clearDetails();
    $("taskLanes").querySelectorAll(".lane-list").forEach((list) => { list.innerHTML = ""; });
    for (const id of ["squadCount", "generatedAt", "cmdLease", "hudStale", "boardCount"]) $(id).textContent = "";
    for (const id of ["cmdLeader", "hudPool"]) $(id).textContent = "—";
    $("squadGrid").innerHTML = '<p class="empty">에이전트 상태를 확인할 수 없습니다.</p>';
    $("boardPlaceholder").hidden = false;
    $("abortBtn").disabled = true;
  }

  async function refresh({ replace = false } = {}) {
    if (snapshotRequest && !replace) return;
    snapshotRequest?.abort();
    const request = snapshotRequest = new AbortController();
    try {
      const response = await fetch("/monitor/snapshot", { headers: authHeaders(), signal: request.signal });
      if (response.status === 401 || response.status === 403) {
        clearSnapshot();
        showToken(true);
        setConnection("error", response.status === 403 ? "운영자 권한 필요" : "인증 필요");
        $("boardPlaceholder").textContent = "접속 토큰을 저장하면 작업 상태가 표시됩니다.";
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const next = await response.json();
      if (request.signal.aborted) return;
      logChanges(next);
      snapshot = next;
      setConnection("ready", "연결됨");
      renderSnapshot();
    } catch (error) {
      if (request.signal.aborted) return;
      setConnection("error", snapshot ? "갱신 지연" : "연결 실패");
      if (!snapshot) $("boardPlaceholder").textContent = `상태를 불러오지 못했습니다. 새로고침으로 다시 시도하세요. (${error.message})`;
      $("abortBtn").disabled = true;
    } finally {
      if (snapshotRequest === request) snapshotRequest = null;
    }
  }

  function badge(state, stale) {
    const tone_ = stale ? "status-warning" : tone(state);
    const iconName = stale ? stateIcons.stale : stateIcons[state];
    return `<span class="badge ${tone_}">${iconName ? icon(iconName) : ""}${esc(stale ? label("stale") : label(state))}</span>`;
  }

  function taskButton(task) {
    const stale = isStale(task);
    const stamp = stale ? task.updated_at : task.created_at || task.updated_at;
    const age = carried(task) || stale
      ? `<span class="mono task-age${stale ? " status-warning" : ""}" data-elapsed="${esc(stamp)}">${elapsedLabel(stamp)}</span>`
      : `<span class="mono task-age">${esc(localTime(task.updated_at))}</span>`;
    return `<button class="task${stale ? " is-stale" : ""}" type="button" data-id="${esc(task.task_id)}" aria-pressed="false"
        title="등록 ${esc(localTime(task.created_at))} · 갱신 ${esc(localTime(task.updated_at))}">
      <span class="task-top"><strong>${esc(task.assignee || "미배정")}</strong>${badge(task.state, stale)}</span>
      <span class="task-meta mono">${esc([task.issue_ref, task.task_id].filter(Boolean).join(" · "))}</span>
      <span>${age}</span>
    </button>`;
  }

  function findTaskButton(id) {
    return [...$("taskLanes").querySelectorAll(".task")].find((button) => button.dataset.id === id);
  }

  function renderLanes(tasks) {
    const queue = tasks.filter((task) => task.state === "submitted");
    const progress = tasks.filter((task) => !queue.includes(task) && !ENDED.includes(task.state));
    const filter = endedFilters[$("endFilter").value] || ENDED;
    const ended = tasks.filter((task) => filter.includes(task.state));
    const stale = progress.filter(isStale).length;
    $("queueCount").textContent = queue.length + "건";
    $("progressCount").textContent = stale ? `${progress.length}건 · 멈춤 ${stale}건` : `${progress.length}건`;
    $("endedCount").textContent = `${Math.min(endedLimit, ended.length)} / ${ended.length}건`;
    $("boardCount").textContent = `전체 ${tasks.length}건`;
    const focusId = document.activeElement?.dataset.id;
    $("queueList").innerHTML = queue.map(taskButton).join("") || '<p class="empty">대기 중인 작업 없음</p>';
    $("progressList").innerHTML = progress.map(taskButton).join("") || '<p class="empty">진행 중인 작업 없음</p>';
    $("endedList").innerHTML = ended.slice(0, endedLimit).map(taskButton).join("") || '<p class="empty">해당 상태의 작업 없음</p>';
    $("showMore").hidden = ended.length <= endedLimit;
    for (const button of $("taskLanes").querySelectorAll(".task")) {
      button.setAttribute("aria-pressed", String(button.dataset.id === selectedId));
    }
    if (focusId) (findTaskButton(focusId) || $("refreshBtn")).focus({ preventScroll: true });
  }

  function renderSnapshot() {
    const tasks = currentTasks();
    $("boardPlaceholder").hidden = true;
    $("generatedAt").textContent = localTime(snapshot.generated_at);
    $("generatedAt").dateTime = snapshot.generated_at || "";
    const coordinator = snapshot.coordinator || {};
    const lease = { active: "유효", expired: "만료", revoked: "박탈", handed_off: "이양", vacant: "공석" };
    $("cmdLeader").textContent = coordinator.status === "active" ? coordinator.leader || "—" : "공석";
    $("cmdLease").textContent = coordinator.lease_until
      ? [lease[coordinator.status] || "—", `임기 ${coordinator.term ?? "—"}`, `만료 ${localTime(coordinator.lease_until)}`].join(" · ")
      : lease[coordinator.status] || "";
    const pool = snapshot.pool || {};
    $("hudPool").textContent = `사용 ${pool.running ?? 0} / ${pool.max_total ?? "제한 없음"}`;
    $("hudStale").textContent = `멈춤 ${pool.stale ?? 0}건`;
    const agents = snapshot.agents || [];
    $("squadCount").textContent = agents.length + "명";
    $("squadGrid").innerHTML = agents.map((agent) => {
      const state = agent.state === "idle" && agent.availability !== "available" ? agent.availability : agent.state;
      return `<div class="agent">
        <strong>${esc(agent.name || agent.id)}</strong>
        <span class="agent-meta">${esc([agent.role, agent.model || agent.family, agent.current_task_id].filter(Boolean).join(" · "))}</span>
        <span class="agent-status ${tone(state)}">${esc(label(state))}</span>
      </div>`;
    }).join("") || '<p class="empty">등록된 에이전트 없음</p>';
    const selected = tasks.find((task) => task.task_id === selectedId);
    if (selectedId && !selected) clearDetails();
    renderLanes(tasks);
    if (selected && displayedDetail && displayedDetail !== detailKey(selected) && !detailRequest) loadTaskDetail(selected);
    $("abortBtn").disabled = canceling || !tasks.some(canCancel);
  }

  async function rpc(method, params, signal) {
    const response = await fetch("/a2a", {
      method: "POST", signal,
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error?.message || data.error || `HTTP ${response.status}`);
    return data.result || {};
  }

  function detailMarkup(result, taskId) {
    const task = result.task || result;
    const job = task.job || {};
    const messages = result.messages || task.messages || [];
    const reply = [...messages].reverse().find((message) => message.intent === "reply")
      || (messages.length > 1 ? messages.at(-1) : null);
    const block = (title, value) => value ? `<section><h3>${title}</h3><pre>${esc(value)}</pre></section>` : "";
    const handoffs = (job.handoffs || []).map((h) => `${h.from} → ${h.to}${h.reason ? ` (${h.reason})` : ""}`);
    const meta = [task.assignee, label(task.state), job.session_name || task.session_name, job.phase].filter(Boolean);
    const times = [`등록 ${localTime(task.created_at)}`, `갱신 ${localTime(task.updated_at)}`];
    return `<div class="detail-content">
      <div><h3>${esc(task.title || taskId)}</h3>
        <p class="muted">${esc(meta.join(" · "))}</p>
        <p class="muted mono">${esc(times.join(" · "))}</p>
        ${job.attempts != null ? `<p class="muted">시도 ${esc(job.attempts)} / ${esc(job.max_attempts ?? "—")}</p>` : ""}
      </div>
      ${block("작업 지시", job.prompt)}
      ${block("인계 이력", handoffs.join("\n"))}
      ${block("대체 에이전트", (job.fallback || []).join(" → "))}
      ${block("최근 오류", job.last_error)}
      ${block("완료 보고", reply?.content || reply?.body)}
      ${canCancel(task) ? '<button class="danger" id="cancelOneBtn" type="button">이 작업 취소</button>' : ""}
    </div>`;
  }

  const detailKey = (task) => `${task.task_id}|${task.updated_at}|${task.state}`;

  async function loadTaskDetail(task) {
    const key = detailKey(task);
    detailRequest?.abort();
    const request = detailRequest = new AbortController();
    try {
      const result = await rpc("tasks/get", { task_id: task.task_id }, request.signal);
      if (request.signal.aborted) return;
      $("detailBox").innerHTML = detailMarkup(result, task.task_id);
      displayedDetail = key;
      $("cancelOneBtn")?.addEventListener("click", (event) => askCancel([task], event.currentTarget));
    } catch (error) {
      if (!request.signal.aborted && displayedDetail !== key) {
        $("detailBox").innerHTML = `<p class="empty">상세 정보를 불러오지 못했습니다. 작업을 다시 선택하세요. (${esc(error.message)})</p>`;
      }
    } finally {
      if (detailRequest === request) detailRequest = null;
    }
  }

  function askCancel(tasks, trigger) {
    if (canceling || !tasks.length || $("connection").dataset.state !== "ready") return;
    pendingCancel = tasks;
    cancelTrigger = trigger;
    $("cancelQuestion").textContent = tasks.length === 1
      ? `작업 ${tasks[0].task_id} 을(를) 취소할까요? 되돌릴 수 없습니다.`
      : `대기·진행 작업 ${tasks.length}건을 모두 취소할까요? 되돌릴 수 없습니다.`;
    $("cancelPanel").hidden = false;
    $("dismissCancel").focus();
  }

  function closeCancel() {
    $("cancelPanel").hidden = true;
    pendingCancel = [];
    const target = cancelTrigger?.isConnected && !cancelTrigger.disabled ? cancelTrigger : $("refreshBtn");
    cancelTrigger = undefined;
    target.focus();
  }

  async function confirmCancel() {
    const ids = pendingCancel.filter((task) => {
      const current = currentTasks().find((item) => item.task_id === task.task_id);
      return current && canCancel(current);
    });
    canceling = true;
    $("abortBtn").disabled = true;
    closeCancel();
    showError();
    const results = await Promise.allSettled(ids.map((task) =>
      rpc("a2a_task_status", { task_id: task.task_id, state: "canceled", active_only: true })));
    canceling = false;
    const failures = results.filter((result) => result.status === "rejected");
    if (ids.length > failures.length) pushLog(`작업 ${ids.length - failures.length}건 취소`);
    if (ids.length === failures.length && !ids.length) pushLog("취소할 수 있는 작업이 없습니다.");
    showError(failures.length ? `작업 ${failures.length}건을 취소하지 못했습니다. ${failures[0].reason.message}` : "");
    await refresh({ replace: true });
    $("abortBtn").disabled = !currentTasks().some(canCancel);
  }

  $("dismissCancel").onclick = closeCancel;
  $("cancelPanel").onkeydown = (event) => { if (event.key === "Escape") closeCancel(); };
  $("confirmCancel").onclick = confirmCancel;

  $("taskLanes").addEventListener("click", (event) => {
    const id = event.target.closest(".task")?.dataset.id;
    const task = currentTasks().find((item) => item.task_id === id);
    if (!task) return;
    if (selectedId !== id) {
      selectedId = id;
      displayedDetail = "";
      $("detailBox").innerHTML = '<p class="empty" role="status">작업 상세를 불러오는 중입니다.</p>';
    }
    renderLanes(currentTasks());
    $("backToTask").hidden = false;
    $("detailHeading").focus();
    loadTaskDetail(task);
  });
  $("backToTask").onclick = () => {
    (findTaskButton(selectedId) || $("refreshBtn")).focus();
    $("taskLanes").scrollIntoView?.({ block: "start" });
  };
  $("endFilter").onchange = () => { endedLimit = PAGE_SIZE; renderLanes(currentTasks()); };
  $("showMore").onclick = () => {
    const firstNew = endedLimit;
    endedLimit += PAGE_SIZE;
    renderLanes(currentTasks());
    $("endedList").children[firstNew]?.focus();
  };
  $("abortBtn").onclick = (event) => askCancel(currentTasks().filter(canCancel), event.currentTarget);
  $("refreshBtn").onclick = () => { showError(); refresh({ replace: true }); };
  $("tokenToggleBtn").onclick = () => {
    showToken($("tokenBar").hidden);
    if (!$("tokenBar").hidden) $("tokenInput").focus();
  };
  function updateToken(value) {
    clearSnapshot();
    setConnection("loading", "연결 중");
    $("boardPlaceholder").textContent = "작업 상태를 불러오는 중입니다.";
    showError();
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
    showToken(!value);
    refresh({ replace: true });
  }
  $("tokenBar").onsubmit = (event) => { event.preventDefault(); updateToken($("tokenInput").value.trim()); };
  $("clearTokenBtn").onclick = () => { $("tokenInput").value = ""; updateToken(""); $("tokenInput").focus(); };
  setInterval(() => {
    document.querySelectorAll("[data-elapsed]").forEach((el) => { el.textContent = elapsedLabel(el.dataset.elapsed); });
  }, 1000);
  setInterval(() => { if ($("autoToggle").checked) refresh(); }, 3000);
  refresh();
})();
