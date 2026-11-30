export default String.raw`(() => {
  for (const dialog of document.querySelectorAll('[data-project-dialog]')) {
  const setup = dialog.dataset.projectDialog === 'setup';
  const content = dialog.querySelector('[data-project-content]');
  const status = dialog.querySelector('[role=status]');
  const fallback = dialog.querySelector('[data-project-fallback]');
  const close = dialog.querySelector('[data-project-close]');
  let controller, origin, scroll;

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
      const page = new DOMParser().parseFromString(await result.text(), 'text/html');
      const article = page.querySelector(setup ? '[data-setup-article]' : '[data-project-article]');
      if (!result.ok || !article || new URL(result.url).origin !== location.origin) throw new Error('detail');
      if (pending.signal.aborted || !dialog.open) return;
      // Import only the server-rendered article. Scripts and navigation stay outside the dialog.
      content.append(document.importNode(article, true));
      status.hidden = true;
      dialog.setAttribute('aria-label', article.dataset.title);
      document.dispatchEvent(new CustomEvent('project-detail-loaded', { detail: { root: content } }));
    } catch {
      if (pending.signal.aborted) return;
      status.textContent = dialog.dataset.error; fallback.hidden = false;
    }
  }
  document.addEventListener('click', event => {
    const link = event.target.closest(setup ? '[data-local-setup]' : '[data-project-detail]');
    if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (new URL(link.href).origin !== location.origin) return;
    event.preventDefault(); open(link);
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => {
    controller?.abort();
    document.dispatchEvent(new CustomEvent('project-detail-closed', { detail: { root: content } }));
    content.replaceChildren();
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    if (scroll) window.scrollTo(...scroll);
  });
  }
})();`;
