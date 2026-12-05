window.monitorWorkBoard = (() => {
  const $ = (id) => document.getElementById(id);
  const sections = [
    ["progress", "진행 중", "진행 중인 작업이 없습니다."],
    ["attention", "입력 필요", "입력이 필요한 작업이 없습니다."],
    ["failed", "실패", "실패한 작업이 없습니다."],
    ["queue", "대기", "이 조건의 대기 작업이 없습니다."],
    ["done", "완료·취소", "완료하거나 취소한 작업이 없습니다."],
  ];
  const queueLabels = {
    ready: "배정 준비", approval: "승인 대기", dependency: "선행 작업",
    blocked: "배정 제약", manual: "수동 대기",
  };
  const blockerLabels = {
    waiting_dependency: "선행 작업 완료 대기", dependency_blocked: "선행 작업 오류",
    permission_denied: "실행 권한 부족", quota_limited: "사용량 제한",
    pool_full: "빈 슬롯 없음", no_capable_agent: "가용 에이전트 없음",
  };
  const root = $("taskLanes");
  const summary = $("workSummary");
  const requestedPages = {};
  const markup = {};
  let current;

  const countText = (count) => count.toLocaleString("ko-KR");
  const queueControl = `<label class="queue-filter">대기 사유
    <select id="queueFilter">
      <option value="">전체</option>
      ${Object.entries(queueLabels).map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}
    </select>
  </label>`;

  function sectionMarkup(key, title) {
    const heading = `<h3 id="work-${key}" tabindex="-1">${title}</h3><span id="work-count-${key}" class="mono muted"></span>`;
    const listing = `<div class="lane-list" id="work-list-${key}"></div>
      <nav class="work-pager" aria-label="${title} 목록 페이지" id="work-pager-${key}" hidden>
        <button type="button" data-page-section="${key}" data-page-step="-1">이전</button>
        <span id="work-page-${key}" class="mono muted" aria-live="polite"></span>
        <button type="button" data-page-section="${key}" data-page-step="1">다음</button>
      </nav>`;
    if (key === "done") return `<details class="work-disclosure work-done" data-work-section="done">
      <summary id="work-done">완료·취소 <span id="work-count-done" class="mono muted"></span></summary>${listing}</details>`;
    return `<section class="work-section work-${key}" data-work-section="${key}" aria-labelledby="work-${key}">
      <div class="work-section-head">${heading}${key === "queue" ? queueControl : ""}</div>
      ${listing}</section>`;
  }

  summary.innerHTML = sections.slice(0, 4).map(([key, title]) =>
    `<a class="work-summary-${key}" href="#work-${key}"><span>${title}</span><strong id="work-total-${key}">—</strong></a>`).join("");
  root.innerHTML = sections.map(([key, title]) => sectionMarkup(key, title)).join("");
  const filter = $("queueFilter");

  function requestURL() {
    const query = new URLSearchParams({ view: "v1" });
    if (filter.value) query.set("queue", filter.value);
    for (const [key, page] of Object.entries(requestedPages)) query.set("page_" + key, page);
    return "/monitor/snapshot?" + query.toString();
  }

  function bind(reload) {
    root.addEventListener("click", (event) => {
      const pageButton = event.target.closest("[data-page-section]");
      if (!pageButton || !current) return;
      const key = pageButton.dataset.pageSection;
      requestedPages[key] = current.sections[key].page + Number(pageButton.dataset.pageStep);
      reload();
    });
    filter.addEventListener("change", () => {
      requestedPages.queue = 1;
      reload();
    });
  }

  function updateList(key, selectedId, html) {
    const list = $("work-list-" + key);
    if (html !== markup[key]) {
      const focused = list.contains(document.activeElement) ? document.activeElement.dataset.id : "";
      list.innerHTML = markup[key] = html;
      if (focused) {
        const next = [...list.querySelectorAll(".task")].find((button) => button.dataset.id === focused);
        (next || $("work-" + key) || list.closest("details").querySelector("summary")).focus({ preventScroll: true });
      }
    }
    for (const button of list.querySelectorAll(".task")) {
      button.setAttribute("aria-pressed", String(button.dataset.id === selectedId));
    }
  }

  function render(board, selectedId, taskButton) {
    current = board;
    summary.hidden = root.hidden = !board;
    if (!board) {
      for (const [key] of sections) {
        updateList(key, "", "");
        $("work-count-" + key).textContent = "";
      }
      root.querySelector(".work-done").open = false;
      return;
    }
    const queueCounts = board.queue_counts;
    const queueTotal = Object.values(queueCounts).reduce((total, count) => total + count, 0);
    for (const option of filter.options) {
      const label = queueLabels[option.value] || "전체";
      option.textContent = `${label} (${countText(option.value ? queueCounts[option.value] || 0 : queueTotal)})`;
    }
    for (const [key, , empty] of sections) {
      const { total, page, pages, tasks } = board.sections[key];
      const counter = $("work-total-" + key);
      if (counter) counter.textContent = countText(key === "queue" ? queueTotal : total);
      $("work-count-" + key).textContent = countText(total);
      updateList(key, selectedId, tasks.map(taskButton).join("") || `<p class="empty">${empty}</p>`);
      const pager = $("work-pager-" + key);
      const [prev, next] = pager.querySelectorAll("button");
      const focusedPager = pager.contains(document.activeElement) ? document.activeElement : null;
      pager.hidden = pages < 2;
      prev.disabled = page <= 1;
      next.disabled = page >= pages;
      const pageLabel = $("work-page-" + key);
      if (pageLabel.textContent !== `${page} / ${pages}`) pageLabel.textContent = `${page} / ${pages}`;
      if (focusedPager && (pager.hidden || focusedPager.disabled)) {
        const fallback = $("work-" + key) || pager.closest("details").querySelector("summary");
        (pager.hidden ? fallback : next.disabled ? prev : next).focus({ preventScroll: true });
      }
      if (key in requestedPages) requestedPages[key] = page;
    }
  }

  const tasks = (board) => Object.values(board?.sections || {}).flatMap((section) => section.tasks);
  const queueHint = (task) => {
    if (task.queue_status === "blocked" || task.queue_status === "dependency") {
      return blockerLabels[task.blocked_reason] || queueLabels[task.queue_status];
    }
    return queueLabels[task.queue_status];
  };

  function waitingTime(task, snapshot) {
    const minutes = Math.floor((Date.parse(snapshot.generated_at) - Date.parse(task.created_at)) / 60_000);
    if (!Number.isFinite(minutes) || minutes < 0) return "";
    if (minutes >= 1440) return `${Math.floor(minutes / 1440)}일 대기`;
    if (minutes >= 60) return `${Math.floor(minutes / 60)}시간 대기`;
    return `${minutes}분 대기`;
  }

  return { bind, render, requestURL, tasks, queueHint, waitingTime };
})();
