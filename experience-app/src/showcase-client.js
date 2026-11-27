export default String.raw`(() => {
  for (const root of document.querySelectorAll('[data-carousel]')) {
    const slides = [...root.querySelectorAll('[data-slide]')];
    if (slides.length < 2) continue;
    const track = root.querySelector('[data-track]');
    const dots = [...root.querySelectorAll('[data-dot]')];
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let index = 0, wanted = !motion.matches, visible = false, hover = false, focused = false, timer, start, swiped = false;
    const schedule = () => {
      clearInterval(timer);
      if (wanted && visible && !hover && !focused && !document.hidden) timer = setInterval(() => show(index + 1), 6000);
    };
    const show = next => {
      index = (next + slides.length) % slides.length;
      track.style.transform = 'translateX(-' + index * 100 + '%)';
      slides.forEach((slide, i) => {
        slide.hidden = false;
        slide.inert = i !== index;
        slide.setAttribute('aria-hidden', String(i !== index));
      });
      dots.forEach((dot, i) => dot.setAttribute('aria-current', String(i === index)));
      schedule();
    };
    const manual = next => { wanted = false; show(next); };
    document.addEventListener('image-viewer-open', () => { wanted = false; schedule(); });
    dots.forEach((dot, i) => dot.addEventListener('click', () => manual(i)));
    root.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault(); manual(index + (event.key === 'ArrowLeft' ? -1 : 1));
      }
    });
    root.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') { hover = true; schedule(); } });
    root.addEventListener('pointerleave', () => { hover = false; schedule(); });
    root.addEventListener('focusin', () => { focused = true; schedule(); });
    root.addEventListener('focusout', event => { focused = root.contains(event.relatedTarget); schedule(); });
    track.addEventListener('pointerdown', event => { start = { x: event.clientX, y: event.clientY }; swiped = false; });
    track.addEventListener('pointerup', event => {
      if (start && Math.abs(event.clientX - start.x) > 45 && Math.abs(event.clientX - start.x) > Math.abs(event.clientY - start.y)) {
        swiped = true;
        manual(index + (event.clientX < start.x ? 1 : -1));
      }
      start = null;
    });
    track.addEventListener('pointercancel', () => { start = null; });
    track.addEventListener('click', event => { if (swiped) { event.preventDefault(); swiped = false; } }, true);
    document.addEventListener('visibilitychange', schedule);
    motion.addEventListener('change', () => { if (motion.matches) wanted = false; schedule(); });
    new IntersectionObserver(entries => { visible = entries[0].isIntersecting; schedule(); }).observe(root);
    root.querySelector('[data-controls]').hidden = false;
    show(0);
  }
})();`;
