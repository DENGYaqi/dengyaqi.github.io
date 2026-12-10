export default String.raw`(() => {
  const disposers = new WeakMap();
  function initialize(root) {
  for (const panel of root.querySelectorAll('[data-local-targets]')) {
    const links = [...panel.querySelectorAll('[data-local-target]')], status = panel.querySelector('[role=status]');
    const retry = panel.querySelector('[data-local-refresh]');
    let timer, pending = false, expires = 0;
    function disable() {
      expires = 0;
      for (const link of links) { link.removeAttribute('href'); link.setAttribute('aria-disabled','true'); link.tabIndex = -1; }
    }
    async function prepare() {
      if (pending || document.hidden || panel.dataset.disposed === 'true') return;
      pending = true; clearTimeout(timer); disable(); retry.hidden = true; status.textContent = panel.dataset.working;
      try {
        const results = await Promise.all(links.map(async link => {
          const response = await fetch(panel.dataset.localTargets, { method:'POST', credentials:'same-origin', cache:'no-store',
            signal:AbortSignal.timeout(10000),
            body:new URLSearchParams({ csrf:panel.dataset.csrf, lang:panel.dataset.lang, target:link.dataset.localTarget }) });
          if (!response.ok) throw new Error('launch');
          const result = await response.json();
          if (!/^yaqi-local:\/\/launch\?ticket=[A-Za-z0-9_.-]+$/.test(result.uri) || !Number.isInteger(result.expires_at) || result.expires_at * 1000 <= Date.now() + 5000) throw new Error('launch');
          return result;
        }));
        if (document.hidden || panel.dataset.disposed === 'true') return;
        expires = Math.min(...results.map(result => result.expires_at * 1000));
        if (expires <= Date.now() + 5000) throw new Error('launch');
        links.forEach((link,index) => { link.href = results[index].uri; link.setAttribute('aria-disabled','false'); link.tabIndex = 0; });
        status.textContent = panel.dataset.ready;
        timer = setTimeout(prepare, Math.min(45000, expires - Date.now() - 5000));
      } catch { disable(); status.textContent = panel.dataset.error; retry.hidden = false; }
      finally { pending = false; }
    }
    for (const link of links) {
      link.addEventListener('click', event => {
        if (!expires || expires <= Date.now() || link.getAttribute('aria-disabled') === 'true') {
          event.preventDefault(); disable(); status.textContent = panel.dataset.expired; prepare(); return;
        }
        link.setAttribute('aria-disabled','true'); status.textContent = panel.dataset.sent;
        // The real click follows the prepared URI. Never synthesize external-app navigation.
        clearTimeout(timer); timer = setTimeout(prepare, 0);
      });
    }
    retry.addEventListener('click', prepare);
    const visibility = () => { clearTimeout(timer); disable(); if (!document.hidden) prepare(); };
    document.addEventListener('visibilitychange', visibility);
    disposers.set(panel, () => { panel.dataset.disposed = 'true'; clearTimeout(timer); disable(); document.removeEventListener('visibilitychange', visibility); });
    prepare();
  }
  for (const panel of root.querySelectorAll('[data-local-launch]')) {
    const form = panel.querySelector('form'), button = form.querySelector('button');
    const status = panel.querySelector('[role=status]'), retry = panel.querySelector('[data-local-retry]');
    let expiryTimer;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled || button.hidden) return;
      button.disabled = true; retry.hidden = true; retry.removeAttribute('href'); clearTimeout(expiryTimer);
      status.textContent = panel.dataset.working;
      try {
        const body = new URLSearchParams(new FormData(form));
        const response = await fetch(panel.dataset.localLaunch, { method: 'POST', credentials: 'same-origin', body, cache: 'no-store' });
        if (!response.ok) throw new Error('launch');
        const result = await response.json();
        if (panel.dataset.disposed === 'true') return;
        if (!/^yaqi-local:\/\/launch\?ticket=[A-Za-z0-9_.-]+$/.test(result.uri) || !Number.isInteger(result.expires_at) || result.expires_at * 1000 <= Date.now()) throw new Error('launch');
        retry.href = result.uri; retry.hidden = false; button.hidden = true;
        panel.querySelector('[data-local-help]').hidden = false;
        status.textContent = panel.dataset.sent;
        expiryTimer = setTimeout(() => { retry.hidden = true; retry.removeAttribute('href'); button.hidden = false; status.textContent = panel.dataset.expired; }, Math.max(0, result.expires_at * 1000 - Date.now()));
        // Leave external-app navigation to the user's direct link click.
      } catch { status.textContent = panel.dataset.error; }
      finally { button.disabled = false; }
    });
    disposers.set(panel, () => { panel.dataset.disposed = 'true'; clearTimeout(expiryTimer); });
    // Prepare only the signed link; opening the application still requires a real click.
    form.requestSubmit?.();
  }
  }
  initialize(document);
  document.addEventListener('project-detail-loaded', event => initialize(event.detail.root));
  document.addEventListener('project-detail-closed', event => {
    for (const panel of event.detail.root.querySelectorAll('[data-local-targets], [data-local-launch]')) disposers.get(panel)?.();
  });
})();`;
