(() => {
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = "dok3_a2a_token";
  const cancelDialog = $("cancelDialog");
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
  let snapshot;
  let selectedId = "";
  let selectedView = "taskLanes";
  let selectedSection;
  let displayedDetail = "";
  let snapshotRequest;
  let detailRequest;
  let canceling = false;
  let cancelSelection = [];
  const logs = [];
  const label = (value) => labels[value] || value || "미확인";
  const tone = (value) => tones[value] || "muted";
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const dateValue = (value) => new Date(typeof value === "number" && value < 1e12 ? value * 1000 : value);
  const time = (value) => value && !Number.isNaN(dateValue(value).valueOf())
    ? dateValue(value).toLocaleTimeString("en-GB", { hourCycle: "h23" }) : "—";
  const fullTime = (value) => value && !Number.isNaN(dateValue(value).valueOf())
    ? dateValue(value).toLocaleString("sv-SE", { hourCycle: "h23" }) : "—";
  const canCancel = (task) => task.state === "working" || task.state === "submitted";
  const format = { esc, label, time, fullTime, tone, canCancel };
  const v1 = window.monitorV1;
  const workBoard = window.monitorWorkBoard;
  const visibleTasks = () => workBoard.tasks(snapshot?.work_board);
  const currentTasks = () => [...visibleTasks(), ...(snapshot?.tasks || [])];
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
    $("confirmCancel").disabled = state !== "ready";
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
    window.monitorMarkdown.clear();
    cancelSelection = [];
    if (cancelDialog.open) cancelDialog.close();
    v1?.render(null);
    workBoard.render(null);
    for (const id of ["squadCount", "generatedAt", "cmdLease", "hudStale"]) $(id).textContent = "";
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
      const response = await fetch(workBoard.requestURL(), { headers: authHeaders(), signal: request.signal });
      if (request.signal.aborted) return;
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

  function findTaskButton(id, view = "taskLanes") {
    return [...$(view).querySelectorAll("[data-task-view]")].find((button) => button.dataset.id === id);
  }

  function renderBoard() {
    workBoard.render(snapshot.work_board, selectedId, (task) => workBoard.taskButton(task, snapshot, format));
    v1?.render(snapshot, selectedId, format);
  }

  function renderSnapshot() {
    const tasks = currentTasks();
    $("boardPlaceholder").hidden = true;
    $("generatedAt").textContent = `갱신 ${fullTime(snapshot.generated_at)}`;
    const coordinator = snapshot.coordinator || {};
    $("cmdLeader").textContent = coordinator.leader || "공석";
    $("cmdLease").textContent = [
      v1.leaseLabel(coordinator.status),
      coordinator.lease_until ? `임기 ${coordinator.term ?? "—"} · 만료 ${fullTime(coordinator.lease_until)}` : "",
    ].filter(Boolean).join(" · ");
    const pool = snapshot.pool || {};
    const stale = snapshot.work_board?.stale || 0;
    $("hudStale").textContent = stale ? `응답 지연 ${stale.toLocaleString("ko-KR")}건` : "";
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
    renderBoard();
    if (selected && displayedDetail && displayedDetail !== detailKey(selected) && !detailRequest) loadTaskDetail(selected);
    $("abortBtn").disabled = canceling || !visibleTasks().some(canCancel);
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

  const detailKey = (task) => `${task.task_id}|${task.updated_at}|${task.state}`;

  async function loadTaskDetail(task) {
    const key = detailKey(task);
    detailRequest?.abort();
    const request = detailRequest = new AbortController();
    try {
      const result = await rpc("tasks/get", { task_id: task.task_id }, request.signal);
      if (request.signal.aborted) return;
      const historyOpen = $("detailBox").querySelector(".v1-messages")?.open;
      $("detailBox").innerHTML = monitorDetailMarkup(result, task.task_id, format, v1);
      if (historyOpen) $("detailBox").querySelector(".v1-messages").open = true;
      displayedDetail = key;
      $("cancelOneBtn")?.addEventListener("click", () => askCancel([task]));
    } catch (error) {
      if (!request.signal.aborted && displayedDetail !== key) {
        $("detailBox").innerHTML = `<p class="empty">상세 정보를 불러오지 못했습니다. 작업을 다시 선택하세요. (${esc(error.message)})</p>`;
      }
    } finally {
      if (detailRequest === request) detailRequest = null;
    }
  }

  function askCancel(tasks) {
    if (canceling || $("connection").dataset.state !== "ready" || !tasks.length || cancelDialog.open) return;
    cancelSelection = tasks;
    $("cancelQuestion").textContent = `선택한 작업 ${tasks.length}건을 취소할까요?`;
    cancelDialog.returnValue = "";
    cancelDialog.showModal();
  }

  cancelDialog.addEventListener("close", () => {
    const tasks = cancelSelection;
    cancelSelection = [];
    if (cancelDialog.returnValue === "cancel-tasks") cancelTasks(tasks);
  });
  async function cancelTasks(tasks) {
    if (canceling || $("connection").dataset.state !== "ready" || !tasks.length) return;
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

  document.querySelector(".workspace").addEventListener("click", (event) => {
    const button = event.target.closest("[data-task-view]");
    const id = button?.dataset.id;
    const task = currentTasks().find((item) => item.task_id === id);
    if (!task) return;
    selectedView = button.dataset.taskView;
    selectedSection = button.closest("[data-work-section]")?.dataset.workSection;
    if (selectedId !== id) {
      selectedId = id;
      displayedDetail = "";
      $("detailBox").innerHTML = '<p class="empty" role="status">작업 상세를 불러오는 중입니다.</p>';
    }
    renderBoard();
    $("backToTask").hidden = false;
    $("detailHeading").focus();
    loadTaskDetail(task);
  });
  $("backToTask").onclick = () => {
    const fallback = selectedSection ? $("work-" + selectedSection) : $("v1StateFilter");
    const target = findTaskButton(selectedId, selectedView) || findTaskButton(selectedId) || fallback || $("boardHeading");
    const disclosure = target.closest("details");
    if (disclosure) disclosure.open = true;
    target.focus();
  };
  $("abortBtn").onclick = () => askCancel(visibleTasks().filter(canCancel));
  workBoard.bind(() => {
    showError();
    setConnection("loading", "목록 갱신 중");
    $("abortBtn").disabled = true;
    refresh({ replace: true });
  });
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
