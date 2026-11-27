export function fitImage(width, height, maxWidth, maxHeight) {
  if (![width, height, maxWidth, maxHeight].every(value => Number.isFinite(value) && value > 0)) return null;
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.min(width, maxWidth, width * scale), height: Math.min(height, maxHeight, height * scale) };
}

export default String.raw`(() => {
  const fitImage = ${fitImage.toString()};
  const viewer = document.querySelector('[data-image-dialog]');
  if (!viewer) return;
  const image = viewer.querySelector('img');
  const viewport = viewer.querySelector('[data-image-viewport]');
  const dots = viewer.querySelector('[data-image-dots]');
  const size = viewer.querySelector('[data-image-size]');
  const error = viewer.querySelector('[data-image-error]');
  let group = [], index = 0, original = false, origin;

  function fit() {
    if (!viewer.open) return;
    const dimensions = fitImage(image.naturalWidth, image.naturalHeight, document.body.clientWidth * .96 - 40, window.innerHeight * .94 - 150);
    image.style.width = !original && dimensions ? dimensions.width + 'px' : '';
    image.style.height = !original && dimensions ? dimensions.height + 'px' : '';
  }
  function show(next) {
    index = (next + group.length) % group.length;
    error.hidden = true;
    image.alt = group[index].querySelector('img').alt;
    image.src = group[index].getAttribute('href');
    viewport.scrollTop = viewport.scrollLeft = 0;
    [...dots.children].forEach((dot, i) => dot.setAttribute('aria-current', String(i === index)));
    fit();
  }
  function open(link) {
    origin = link;
    const seen = new Set();
    group = [...document.querySelectorAll('[data-image-group]')].filter(candidate => {
      if (candidate.dataset.imageGroup !== link.dataset.imageGroup || !candidate.querySelector('img')) return false;
      const href = candidate.getAttribute('href');
      if (seen.has(href)) return false;
      seen.add(href); return true;
    });
    index = group.findIndex(candidate => candidate.getAttribute('href') === link.getAttribute('href'));
    dots.replaceChildren();
    if (group.length > 1) group.forEach((candidate, i) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.setAttribute('aria-label', candidate.querySelector('img').alt + ' ' + (i + 1));
      dot.addEventListener('click', () => show(i));
      dots.append(dot);
    });
    original = false;
    viewer.classList.remove('original-size');
    size.textContent = viewer.dataset.original;
    size.setAttribute('aria-pressed', 'false');
    viewer.showModal();
    viewer.dispatchEvent(new Event('image-open'));
    show(index);
  }

  for (const dialog of document.querySelectorAll('dialog')) {
    let opener, x, y;
    dialog.addEventListener('image-open', event => {
      opener = dialog === viewer ? origin : event.detail?.origin;
      x = window.scrollX; y = window.scrollY;
      document.dispatchEvent(new CustomEvent('image-viewer-open', { detail: { origin: opener, dialog } }));
    });
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      if (x !== undefined) window.scrollTo(x, y);
    });
  }
  for (const link of document.querySelectorAll('[data-image-group]')) link.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); open(link);
  });
  viewer.querySelector('[data-image-close]').addEventListener('click', () => viewer.close());
  size.addEventListener('click', () => {
    original = !original;
    viewer.classList.toggle('original-size', original);
    size.textContent = original ? viewer.dataset.fit : viewer.dataset.original;
    size.setAttribute('aria-pressed', String(original));
    viewport.scrollTop = viewport.scrollLeft = 0;
    fit();
  });
  viewer.addEventListener('close', () => { image.removeAttribute('src'); image.style.width = image.style.height = ''; dots.replaceChildren(); });
  viewer.addEventListener('keydown', event => {
    if (original || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); show(index + (event.key === 'ArrowRight' ? 1 : -1));
  });
  let start;
  viewport.addEventListener('pointerdown', event => { start = { x: event.clientX, y: event.clientY }; });
  viewport.addEventListener('pointerup', event => {
    if (!original && start && Math.abs(event.clientX - start.x) > 45 && Math.abs(event.clientX - start.x) > Math.abs(event.clientY - start.y)) show(index + (event.clientX < start.x ? 1 : -1));
    start = null;
  });
  viewport.addEventListener('pointercancel', () => { start = null; });
  image.addEventListener('load', () => { error.hidden = true; fit(); });
  image.addEventListener('error', () => { if (viewer.open) error.hidden = false; });
  window.addEventListener('resize', fit);

  for (const stage of document.querySelectorAll('.carousel-window')) {
    const first = stage.querySelector('img');
    const resize = () => {
      const dimensions = fitImage(first.naturalWidth, first.naturalHeight, stage.clientWidth, parseFloat(getComputedStyle(stage).maxHeight));
      if (!dimensions) return;
      stage.style.height = dimensions.height + 'px';
      for (const img of stage.querySelectorAll('img')) {
        const fitted = fitImage(img.naturalWidth, img.naturalHeight, stage.clientWidth, dimensions.height);
        if (fitted) { img.style.width = fitted.width + 'px'; img.style.height = fitted.height + 'px'; }
      }
    };
    stage.querySelectorAll('img').forEach(img => img.addEventListener('load', resize));
    window.addEventListener('resize', resize);
    resize();
  }
})();`;
