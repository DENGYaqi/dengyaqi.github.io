export default String.raw`(() => {
  const stops = [];
  for (const section of document.querySelectorAll('[data-demo]')) {
    const preview = section.querySelector('.demo-preview');
    const dialog = section.querySelector('dialog');
    const enlarged = dialog.querySelector('img');
    const buttons = section.querySelectorAll('.demo-play');
    const errors = section.querySelectorAll('.demo-error');
    const size = section.querySelector('.demo-size');
    let playing = false;

    function show(active) {
      playing = active;
      const source = active ? section.dataset.demo : section.dataset.poster;
      preview.src = dialog.open ? section.dataset.poster : source;
      if (dialog.open) enlarged.src = source;
      for (const button of buttons) {
        button.textContent = active ? section.dataset.stop : section.dataset.play;
        button.setAttribute('aria-pressed', String(active));
      }
    }
    const stop = () => { if (playing) show(false); };
    stops.push(stop);
    document.addEventListener('image-viewer-open', event => { if (event.detail.dialog !== dialog) stop(); });
    for (const button of buttons) button.addEventListener('click', () => {
      const active = !playing;
      stops.forEach(stop => stop());
      errors.forEach(error => { error.hidden = true; });
      show(active);
    });
    for (const img of [preview, enlarged]) img.addEventListener('error', () => {
      stop();
      errors.forEach(error => { error.hidden = false; });
    });
    const open = () => {
      const origin = document.activeElement;
      enlarged.src = preview.src;
      dialog.showModal();
      dialog.dispatchEvent(new CustomEvent('image-open', { detail: { origin } }));
      preview.src = section.dataset.poster;
    };
    section.querySelector('.demo-zoom').addEventListener('click', open);
    section.querySelector('.demo-thumbnail').addEventListener('click', event => { event.preventDefault(); open(); });
    section.querySelector('.demo-close').addEventListener('click', () => dialog.close());
    size.addEventListener('click', () => {
      const original = dialog.classList.toggle('original-size');
      size.setAttribute('aria-pressed', String(original));
      size.textContent = original ? dialog.dataset.fit : dialog.dataset.original;
    });
    dialog.addEventListener('close', () => {
      stop();
      enlarged.removeAttribute('src');
      dialog.classList.remove('original-size');
      size.setAttribute('aria-pressed', 'false');
      size.textContent = dialog.dataset.original;
    });
    section.querySelectorAll('[data-demo-controls]').forEach(controls => { controls.hidden = false; });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stops.forEach(stop => stop());
  });
})();`;
