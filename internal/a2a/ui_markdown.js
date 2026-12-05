window.monitorMarkdown = (() => {
  const markdown = window.markdownit({ html: false, linkify: false });
  const validateLink = markdown.validateLink;
  const dialog = document.getElementById("markdownDialog");
  const content = document.getElementById("markdownDocument");
  const prompts = new WeakMap();
  let opener;

  markdown.validateLink = (url) => {
    if (!validateLink(url)) return false;
    try {
      return ["http:", "https:", "mailto:"].includes(new URL(url, location.href).protocol);
    } catch {
      return false;
    }
  };
  markdown.renderer.rules.image = (tokens, index) => {
    const alt = tokens[index].content;
    return `<span class="muted">[${markdown.utils.escapeHtml(alt || "이미지")}]</span>`;
  };

  function taskPrompt(source, escape) {
    return `<section class="prompt">
      <div class="prompt-heading">
        <h3>작업 지시</h3>
        <button type="button" data-open-markdown>크게 보기</button>
      </div>
      <article class="markdown-body markdown-preview" aria-label="작업 지시 미리보기" tabindex="0">${markdown.render(source)}</article>
      <details class="prompt-source">
        <summary>Markdown 원문</summary>
        <pre>${escape(source)}</pre>
      </details>
    </section>`;
  }

  function renderInto(target, source, escape) {
    if (prompts.get(target) === source) return;
    prompts.set(target, source);
    target.hidden = !source;
    target.innerHTML = source ? taskPrompt(source, escape) : "";
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-markdown]");
    if (!button || dialog.open) return;
    opener = button;
    const preview = button.closest(".prompt").querySelector(".markdown-preview");
    content.replaceChildren(...[...preview.childNodes].map((node) => node.cloneNode(true)));
    content.scrollTop = 0;
    dialog.showModal();
  });

  function clear() {
    opener = undefined;
    if (dialog.open) dialog.close();
    content.replaceChildren();
  }
  dialog.addEventListener("close", () => {
    if (opener && !opener.isConnected) {
      (document.querySelector("[data-open-markdown]") || document.getElementById("detailHeading")).focus();
    }
    opener = undefined;
    content.replaceChildren();
  });

  return { renderInto, clear };
})();
