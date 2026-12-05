export default String.raw`(() => {
  for (const dialog of document.querySelectorAll('[data-project-dialog]')) {
  const kind = dialog.dataset.projectDialog || 'project';
  const request = kind === 'request';
  const linkSelector = kind === 'setup' ? '[data-local-setup]' : request ? '[data-request-access]' : '[data-project-detail]';
  const articleSelector = kind === 'setup' ? '[data-setup-article]' : request ? '[data-request-article]' : '[data-project-article]';
  const content = dialog.querySelector('[data-project-content]');
  const status = dialog.querySelector('[role=status]');
  const fallback = dialog.querySelector('[data-project-fallback]');
  const close = dialog.querySelector('[data-project-close]');
  let controller, origin, scroll, submitting;

  async function render(result, pending, posted = false) {
    const page = new DOMParser().parseFromString(await result.text(), 'text/html');
    const article = page.querySelector(articleSelector);
    if ((!result.ok && !(posted && [400,403].includes(result.status))) || !article || new URL(result.url).origin !== location.origin) throw new Error('detail');
    if (pending.signal.aborted || controller !== pending || !dialog.open) return;
    // Import only the server-rendered article. Scripts and navigation stay outside the dialog.
    content.replaceChildren(document.importNode(article, true));
    status.hidden = true;
    dialog.setAttribute('aria-label', article.dataset.title);
    document.dispatchEvent(new CustomEvent('project-detail-loaded', { detail: { root: content } }));
  }

  async function open(link) {
    controller?.abort();
    controller = new AbortController();
    const pending = controller;
    origin = link; scroll = [window.scrollX, window.scrollY];
    content.replaceChildren();
    status.textContent = dialog.dataset.loading; status.hidden = false;
    fallback.href = link.href; fallback.hidden = true;
    dialog.showModal(); close.focus(); dialog.scrollTop = 0;
    document.dispatchEvent(new CustomEvent('image-viewer-open', { detail: { origin: link, dialog } }));
    try {
      const result = await fetch(link.href, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([pending.signal, AbortSignal.timeout(15000)]) });
      await render(result, pending);
    } catch {
      if (pending.signal.aborted) return;
      status.textContent = dialog.dataset.error; fallback.hidden = false;
    }
  }
  document.addEventListener('click', event => {
    const link = event.target.closest(linkSelector);
    if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (new URL(link.href).origin !== location.origin) return;
    event.preventDefault(); open(link);
  });
  if (request) dialog.addEventListener('submit', async event => {
    const form = event.target;
    if (!form.matches('[data-request-form]')) return;
    event.preventDefault();
    if (submitting) return;
    const button = form.querySelector('button[type=submit]');
    controller?.abort();
    const pending = controller = submitting = new AbortController();
    if (button) button.disabled = true;
    status.hidden = true; fallback.hidden = true;
    try {
      if (new URL(form.action).origin !== location.origin) throw new Error('origin');
      const result = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)), credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([pending.signal, AbortSignal.timeout(15000)]) });
      await render(result, pending, true);
    } catch {
      if (!pending.signal.aborted) { status.textContent = dialog.dataset.error; status.hidden = false; fallback.hidden = false; }
    } finally {
      if (submitting === pending) submitting = null;
      if (button) button.disabled = false;
    }
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => {
    controller?.abort();
    submitting = null;
    document.dispatchEvent(new CustomEvent('project-detail-closed', { detail: { root: content } }));
    content.replaceChildren();
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    if (scroll) window.scrollTo(...scroll);
  });
  }
})();`;
