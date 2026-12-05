(() => {
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = "dok3_a2a_token";
  const PAGE_SIZE = 20;
  const F = window.monitorFormat;
  const { ENDED, endedFilters, label, tone, esc, canCancel, time, elapsedLabel } = F;
  let snapshot;
  let selectedId = "";
  let selectedView = "taskLanes";
  let displayedDetail = "";
  let snapshotRequest;
  let detailRequest;
  let endedLimit = PAGE_SIZE;
  let pendingCancel = [];
  let cancelTrigger;
  let canceling = false;
  const logs = [];

  const format = { esc, label, time, tone, canCancel };
  const v1 = window.monitorV1;
  const currentTasks = () => snapshot?.tasks || [];

  // 멈춤 판정은 화면이 아니라 작업별 계산으로 한다. 풀 집계(pool.stale)는 비동기 정리
  // 시점에 따라 0 으로 남을 수 있어 화면 표시 기준으로 쓰지 않는다.
  const isStale = (task) => F.isStale(task, snapshot);
  const staleCount = (tasks) => F.staleCount(tasks, snapshot);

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
    v1?.render(null);
    for (const id of ["queueList", "progressList", "endedList"]) $(id).innerHTML = "";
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

  function findTaskButton(id, view = "taskLanes") {
    return [...$(view).querySelectorAll("[data-task-view]")].find((button) => button.dataset.id === id);
  }

  function renderBoard(tasks) {
    const queue = tasks.filter((task) => task.state === "submitted");
    const endedStates = endedFilters[$("endFilter").value] || ENDED;
    const ended = tasks.filter((task) => endedStates.includes(task.state));
    const progress = tasks.filter((task) => !queue.includes(task) && !ENDED.includes(task.state));
    const stale = staleCount(progress);
    $("queueCount").textContent = queue.length + "건";
    $("progressCount").textContent = stale ? `${progress.length}건 · 멈춤 ${stale}건` : `${progress.length}건`;
    $("endedCount").textContent = `${Math.min(endedLimit, ended.length)} / ${ended.length}건`;
    $("boardCount").textContent = `전체 ${tasks.length}건`;
    const focusId = $("taskLanes").contains(document.activeElement) ? document.activeElement.dataset.id : "";
    const fill = (id, list, empty) => {
      $(id).innerHTML = list.map((task) => F.taskButton(task, isStale(task))).join("") || `<p class="empty">${empty}</p>`;
    };
    fill("queueList", queue, "대기 중인 작업 없음");
    fill("progressList", progress, "진행 중인 작업 없음");
    fill("endedList", ended.slice(0, endedLimit), "해당 상태의 작업 없음");
    $("showMore").hidden = ended.length <= endedLimit;
    for (const button of $("taskLanes").querySelectorAll(".task")) {
      button.setAttribute("aria-pressed", String(button.dataset.id === selectedId));
    }
    if (focusId) (findTaskButton(focusId) || $("refreshBtn")).focus({ preventScroll: true });
    v1?.render(snapshot, selectedId, format);
  }

  function renderSnapshot() {
    const tasks = currentTasks();
    $("boardPlaceholder").hidden = true;
    $("generatedAt").textContent = time(snapshot.generated_at);
    $("generatedAt").dateTime = snapshot.generated_at || "";
    const coordinator = snapshot.coordinator || {};
    $("cmdLeader").textContent = coordinator.status === "active" ? coordinator.leader || "—" : "공석";
    $("cmdLease").textContent = F.leaseText(coordinator);
    const pool = snapshot.pool || {};
    // 상단 멈춤 수는 화면에 보이는 작업별 계산값과 같은 출처를 쓴다.
    $("hudPool").textContent = `사용 ${pool.running ?? 0} / ${pool.max_total ?? "제한 없음"}`;
    $("hudStale").textContent = `멈춤 ${staleCount(tasks)}건`;
    const agents = snapshot.agents || [];
    $("squadCount").textContent = agents.length + "명";
    $("squadGrid").innerHTML = agents.map(F.agentRow).join("") || '<p class="empty">등록된 에이전트 없음</p>';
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
      $("cancelOneBtn")?.addEventListener("click", (event) => askCancel([task], event.currentTarget));
    } catch (error) {
      if (!request.signal.aborted && displayedDetail !== key) {
        $("detailBox").innerHTML = `<p class="empty">상세 정보를 불러오지 못했습니다. 작업을 다시 선택하세요. (${esc(error.message)})</p>`;
      }
    } finally {
      if (detailRequest === request) detailRequest = null;
    }
  }

  // window.confirm 대신 화면 안 확인 단계를 거친다. 확인 전에는 요청을 보내지 않는다.
  function askCancel(tasks, trigger) {
    if (canceling || $("connection").dataset.state !== "ready" || !tasks.length) return;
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
    else if (!ids.length) pushLog("취소할 수 있는 작업이 없습니다.");
    showError(failures.length ? `작업 ${failures.length}건을 취소하지 못했습니다. ${failures[0].reason.message}` : "");
    await refresh({ replace: true });
    $("abortBtn").disabled = !currentTasks().some(canCancel);
  }

  $("dismissCancel").onclick = closeCancel;
  $("cancelPanel").onkeydown = (event) => { if (event.key === "Escape") closeCancel(); };
  $("confirmCancel").onclick = confirmCancel;

  document.querySelector(".workspace").addEventListener("click", (event) => {
    const button = event.target.closest("[data-task-view]");
    const id = button?.dataset.id;
    const task = currentTasks().find((item) => item.task_id === id);
    if (!task) return;
    selectedView = button.dataset.taskView;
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
  $("backToTask").onclick = () => (findTaskButton(selectedId, selectedView) || findTaskButton(selectedId))?.focus();
  $("endFilter").onchange = () => { endedLimit = PAGE_SIZE; renderBoard(currentTasks()); };
  $("showMore").onclick = () => {
    const firstNew = endedLimit;
    endedLimit += PAGE_SIZE;
    renderBoard(currentTasks());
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
