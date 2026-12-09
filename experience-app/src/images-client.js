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
  const error = viewer.querySelector('[data-image-error]');
  let origin;

  function fit() {
    if (!viewer.open) return;
    const dimensions = fitImage(image.naturalWidth, image.naturalHeight, document.body.clientWidth * .96, window.innerHeight * .94 - parseFloat(getComputedStyle(viewer).paddingTop));
    image.style.width = dimensions ? dimensions.width + 'px' : '';
    image.style.height = dimensions ? dimensions.height + 'px' : '';
  }
  function open(link) {
    origin = link;
    error.hidden = true;
    image.alt = link.querySelector('img').alt;
    image.src = link.getAttribute('href');
    viewport.scrollTop = viewport.scrollLeft = 0;
    viewer.showModal();
    viewer.dispatchEvent(new Event('image-open'));
    fit();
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
  function openImage(event, link) {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); open(link);
  }
  for (const link of document.querySelectorAll('[data-image-group]')) link.addEventListener('click', event => openImage(event, link));
  document.addEventListener('project-detail-loaded', event => {
    for (const link of event.detail.root.querySelectorAll('[data-image-group]')) link.addEventListener('click', event => openImage(event, link));
  });
  viewer.querySelector('[data-image-close]').addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => { image.removeAttribute('src'); image.style.width = image.style.height = ''; });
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
