(() => {
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = "dok3_a2a_token";
  const labels = {
    working: "진행 중", submitted: "대기", completed: "완료", failed: "실패",
    canceled: "취소", "input-required": "입력 필요", rejected: "거절",
    idle: "유휴", waiting: "대기", stale: "응답 지연", offline: "오프라인",
    limited: "제한", unknown: "가용성 미확인", error: "오류",
  };
  const tones = {
    working: "status-progress", failed: "status-failed", error: "status-failed",
    rejected: "status-failed", stale: "status-warning", limited: "status-warning",
    "input-required": "status-warning", offline: "status-failed",
  };
  const laneSpecs = [
    ["progress", "진행 중", "진행 중인 작업 없음"],
    ["attention", "확인 필요", "확인이 필요한 작업 없음"],
    ["queue", "대기", "대기 중인 작업 없음"],
    ["done", "완료·취소", "완료·취소된 작업 없음"],
  ];
  let snapshot;
  let selectedId = "";
  let displayedDetail = "";
  let lanesMarkup = "";
  let snapshotRequest;
  let detailRequest;
  let canceling = false;
  const logs = [];

  const label = (value) => labels[value] || value || "미확인";
  const tone = (value) => tones[value] || "muted";
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const time = (value) => value ? new Date(value).toLocaleTimeString("en-GB", { hourCycle: "h23" }) : "—";
  const canCancel = (task) => task.state === "working" || task.state === "submitted";
  const currentTasks = () => snapshot?.tasks || [];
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
    logs.unshift([time(Date.now()), message]);
    if (logs.length > 40) logs.pop();
    $("logCount").textContent = logs.length;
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
    $("taskLanes").innerHTML = lanesMarkup = "";
    for (const id of ["squadCount", "generatedAt", "cmdLease"]) $(id).textContent = "";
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

  function laneFor(task) {
    if (task.state === "working") return "progress";
    if (task.state === "submitted") return "queue";
    if (task.state === "completed" || task.state === "canceled") return "done";
    return "attention";
  }

  function taskButton(task) {
    const elapsed = Math.floor((Date.parse(snapshot.generated_at) - Date.parse(task.created_at)) / 60_000);
    const stamp = task.state === "working" && elapsed >= 0 ? `${elapsed}분 경과` : time(task.updated_at);
    return `<button class="task" type="button" data-id="${esc(task.task_id)}" aria-pressed="false">
      <span class="task-top"><strong>${esc(task.assignee || "미배정")}</strong>
        <span class="task-time mono" title="마지막 갱신 ${esc(time(task.updated_at))}">${esc(stamp)}</span></span>
      <span class="task-meta mono">${esc([task.issue_ref, task.task_id].filter(Boolean).join(" · "))}</span>
      <span class="task-state ${tone(task.state)}">${esc(label(task.state))}</span>
    </button>`;
  }

  function findTaskButton(id) {
    return [...$("taskLanes").querySelectorAll(".task")].find((button) => button.dataset.id === id);
  }

  function renderBoard(tasks) {
    const lanes = { progress: [], attention: [], queue: [], done: [] };
    for (const task of tasks) lanes[laneFor(task)].push(task);
    const markup = laneSpecs.map(([key, title, empty]) => `<section class="lane lane-${key}" aria-labelledby="lane-${key}">
      <div class="lane-head"><h3 id="lane-${key}">${title}</h3><span class="mono">${lanes[key].length}</span></div>
      <div class="lane-list">${lanes[key].map(taskButton).join("") || `<p class="empty">${empty}</p>`}</div>
    </section>`).join("");
    if (markup !== lanesMarkup) {
      const focusId = document.activeElement?.dataset.id;
      $("taskLanes").innerHTML = lanesMarkup = markup;
      if (focusId) (findTaskButton(focusId) || $("refreshBtn")).focus({ preventScroll: true });
    }
    for (const button of $("taskLanes").querySelectorAll(".task")) {
      button.setAttribute("aria-pressed", String(button.dataset.id === selectedId));
    }
  }

  function renderSnapshot() {
    const tasks = currentTasks();
    $("boardPlaceholder").hidden = true;
    $("generatedAt").textContent = `갱신 ${time(snapshot.generated_at)}`;
    const coordinator = snapshot.coordinator || {};
    $("cmdLeader").textContent = coordinator.leader || "공석";
    $("cmdLease").textContent = coordinator.lease_until ? `임기 ${coordinator.term ?? "—"} · 만료 ${time(coordinator.lease_until)}` : "";
    const pool = snapshot.pool || {};
    $("hudPool").textContent = `${pool.running ?? 0} / ${pool.max_total || "제한 없음"}`;
    const agents = snapshot.agents || [];
    $("squadCount").textContent = `${agents.length}명`;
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
    renderBoard(tasks);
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
    return `<div class="detail-content">
      <div><h3>${esc(task.title || taskId)}</h3>
        <p class="muted">${esc([task.assignee, label(task.state), job.session_name || task.session_name, job.phase].filter(Boolean).join(" · "))}</p>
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
      $("cancelOneBtn")?.addEventListener("click", () => cancelTasks([task]));
    } catch (error) {
      if (!request.signal.aborted && displayedDetail !== key) {
        $("detailBox").innerHTML = `<p class="empty">상세 정보를 불러오지 못했습니다. 작업을 다시 선택하세요. (${esc(error.message)})</p>`;
      }
    } finally {
      if (detailRequest === request) detailRequest = null;
    }
  }

  async function cancelTasks(tasks) {
    if (canceling || $("connection").dataset.state !== "ready" || !tasks.length
        || !confirm(`작업 ${tasks.length}건을 취소할까요?`)) return;
    canceling = true;
    $("abortBtn").disabled = true;
    if ($("cancelOneBtn")) $("cancelOneBtn").disabled = true;
    const results = await Promise.allSettled(tasks.map((task) =>
      rpc("a2a_task_status", { task_id: task.task_id, state: "canceled", active_only: true })));
    canceling = false;
    const failures = results.filter((result) => result.status === "rejected");
    const failed = failures.length;
    if (failed < tasks.length) pushLog(`작업 ${tasks.length - failed}건 취소`);
    showError(failed ? `작업 ${failed}건을 취소하지 못했습니다. ${failures[0].reason.message}` : "");
    await refresh({ replace: true });
    if ($("cancelOneBtn")) $("cancelOneBtn").disabled = false;
  }

  $("taskLanes").addEventListener("click", (event) => {
    const id = event.target.closest(".task")?.dataset.id;
    const task = currentTasks().find((item) => item.task_id === id);
    if (!task) return;
    if (selectedId !== id) {
      selectedId = id;
      displayedDetail = "";
      $("detailBox").innerHTML = '<p class="empty" role="status">작업 상세를 불러오는 중입니다.</p>';
    }
    renderBoard(currentTasks());
    $("backToTask").hidden = false;
    $("detailHeading").focus();
    loadTaskDetail(task);
  });
  $("backToTask").onclick = () => findTaskButton(selectedId)?.focus();
  $("abortBtn").onclick = () => cancelTasks(currentTasks().filter(canCancel));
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
  setInterval(() => { if ($("autoToggle").checked) refresh(); }, 3000);
  refresh();
})();
