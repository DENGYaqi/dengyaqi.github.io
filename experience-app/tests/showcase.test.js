import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import client from '../src/showcase-client.js';

for (const reduced of [false, true]) test(`minimal carousel supports motion preference (${reduced}), automatic and manual navigation`, () => {
  class Element extends EventTarget {
    hidden = true; style = {}; attributes = {};
    setAttribute(k, v) { this.attributes[k] = v; }
    contains(value) { return value === this; }
    emit(type, fields = {}) { const event = new Event(type, { cancelable: true }); Object.assign(event, fields); this.dispatchEvent(event); return event; }
  }
  const root = new Element(), document = new Element(), motion = new Element();
  document.hidden = false; motion.matches = reduced;
  const slides = Array.from({ length: 3 }, () => new Element());
  const dots = slides.map(() => new Element());
  const controls = Object.fromEntries(['track', 'controls'].map(key => [key, new Element()]));
  root.querySelector = selector => controls[selector.slice(6, -1)];
  root.querySelectorAll = selector => selector === '[data-slide]' ? slides : dots;
  document.querySelectorAll = () => [root];
  let tick, intersect;
  runInNewContext(client, { document, matchMedia: () => motion,
    setInterval(fn, ms) { assert.equal(ms, 6000); tick = fn; return 1; },
    clearInterval() { tick = undefined; },
    IntersectionObserver: class { constructor(fn) { intersect = fn; } observe() {} },
  });
  const active = () => slides.findIndex(slide => !slide.inert);
  const visible = value => intersect([{ isIntersecting: value }]);
  visible(true);
  if (reduced) assert.equal(tick, undefined);
  else {
    assert.ok(tick); tick(); assert.equal(active(), 1);
    root.emit('pointerenter', { pointerType: 'mouse' }); assert.equal(tick, undefined);
    root.emit('pointerleave'); assert.ok(tick);
    root.emit('focusin'); assert.equal(tick, undefined);
    root.emit('focusout', { relatedTarget: null }); assert.ok(tick);
    document.hidden = true; document.emit('visibilitychange'); assert.equal(tick, undefined);
    document.hidden = false; document.emit('visibilitychange'); assert.ok(tick);
    visible(false); assert.equal(tick, undefined); visible(true); assert.ok(tick);
  }
  dots[2].emit('click'); assert.equal(active(), 2);
  assert.equal(tick, undefined);
  visible(false); visible(true); assert.equal(tick, undefined);
  root.emit('keydown', { key: 'ArrowRight' }); assert.equal(active(), 0);
  root.emit('keydown', { key: 'ArrowLeft' }); assert.equal(active(), 2);
  dots[1].emit('click'); assert.equal(active(), 1);
  controls.track.emit('pointerdown', { clientX: 150, clientY: 80 });
  controls.track.emit('pointerup', { clientX: 30, clientY: 90 }); assert.equal(active(), 2);
  assert.equal(controls.track.emit('click').defaultPrevented, true);
  controls.track.emit('pointerdown', { clientX: 100, clientY: 80 });
  controls.track.emit('pointerup', { clientX: 100, clientY: 80 });
  assert.equal(controls.track.emit('click').defaultPrevented, false);
  assert.equal(tick, undefined);
  assert.equal(controls.controls.hidden, false);
  assert.equal(slides[0].attributes['aria-hidden'], 'true');
});
