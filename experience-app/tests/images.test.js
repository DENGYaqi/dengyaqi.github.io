import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import client, { fitImage } from '../src/images-client.js';

test('image sizing contains landscape, portrait, square and long images without upscaling', () => {
  for (const [w,h,mw,mh] of [[1920,1080,1000,700],[1080,2400,1000,700],[800,800,350,400],[1200,18000,350,400],[100,80,1000,700]]) {
    const size = fitImage(w,h,mw,mh);
    assert.ok(size.width <= mw && size.height <= mh && size.width <= w && size.height <= h);
    assert.ok(Math.abs(size.width / size.height - w / h) < 0.000001);
  }
  assert.equal(fitImage(0,100,350,400), null);
  assert.equal(fitImage(100,100,Infinity,400), null);
});

test('page viewer groups and deduplicates project media, restores focus, handles errors and backdrop', () => {
  let document;
  class Element extends EventTarget {
    style = {}; dataset = {}; children = []; attributes = {}; hidden = true; classes = new Set(); isConnected = true;
    classList = { remove: name => this.classes.delete(name), toggle: (name,on) => on ? this.classes.add(name) : this.classes.delete(name) };
    setAttribute(k,v) { this.attributes[k] = v; }
    getAttribute(k) { return this.attributes[k]; }
    removeAttribute(k) { delete this[k]; delete this.attributes[k]; }
    append(el) { this.children.push(el); }
    replaceChildren() { this.children = []; }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.emit('close'); }
    getBoundingClientRect() { return { left:20,top:20,right:900,bottom:700 }; }
    emit(type, properties={}) { const event = new Event(type,{cancelable:true}); Object.assign(event,properties); this.dispatchEvent(event); return event; }
  }
  document = new Element();
  document.body = { clientWidth:985 };
  const viewer = new Element(); viewer.dataset = { original:'Original',fit:'Fit' };
  const controls = Object.fromEntries(['img','[data-image-viewport]','[data-image-dots]','[data-image-size]','[data-image-error]','[data-image-close]'].map(key=>[key,new Element()]));
  controls.img.naturalWidth = 1200; controls.img.naturalHeight = 2400;
  viewer.querySelector = key => controls[key];
  const links = [['a','/a'],['a','/b'],['a','/a'],['other','/foreign']].map(([group,href]) => {
    const link = new Element(), img = new Element(); img.alt=href;
    link.dataset.imageGroup=group;link.setAttribute('href',href);link.querySelector=()=>img;return link;
  });
  const landscape = new Element(), portrait = new Element(), stage = new Element();
  Object.assign(landscape,{naturalWidth:1920,naturalHeight:1080});
  Object.assign(portrait,{naturalWidth:1080,naturalHeight:2400});
  stage.clientWidth=400;stage.querySelector=()=>landscape;stage.querySelectorAll=()=>[landscape,portrait];
  document.querySelector = () => viewer;
  document.querySelectorAll = selector => selector==='dialog' ? [viewer] : selector==='[data-image-group]' ? links : [stage];
  document.createElement = () => new Element();
  let restored, opened;
  document.addEventListener('image-viewer-open', e => { opened=e.detail.origin; });
  const window = new Element(); Object.assign(window,{innerWidth:1000,innerHeight:800,scrollX:10,scrollY:900,scrollTo:(x,y)=>{restored=[x,y];}});
  runInNewContext(client,{document,window,Event,CustomEvent,getComputedStyle:()=>({maxHeight:'520px'})});
  assert.equal(stage.style.height,'225px');assert.equal(portrait.style.height,'225px');assert.equal(portrait.style.width,'101.25px');
  stage.clientWidth=240;window.emit('resize');assert.equal(stage.style.height,'135px');
  assert.ok(links[0].emit('click',{button:0}).defaultPrevented);
  assert.equal(viewer.open,true);assert.equal(opened,links[0]);assert.equal(controls.img.src,'/a');
  const dots = controls['[data-image-dots]'];assert.equal(dots.children.length,2);
  dots.children[1].emit('click');assert.equal(controls.img.src,'/b');
  controls['[data-image-size]'].emit('click');assert.equal(controls.img.style.width,'');assert.equal(controls['[data-image-size]'].textContent,'Fit');
  viewer.emit('keydown',{key:'ArrowLeft'});assert.equal(controls.img.src,'/b');
  controls['[data-image-size]'].emit('click');viewer.emit('keydown',{key:'ArrowLeft'});assert.equal(controls.img.src,'/a');
  controls.img.emit('error');assert.equal(controls['[data-image-error]'].hidden,false);
  controls['[data-image-close]'].emit('click');assert.equal(viewer.open,false);assert.equal(controls.img.src,undefined);
  assert.equal(document.activeElement,links[0]);assert.deepEqual(restored,[10,900]);
  links[3].emit('click',{button:0});assert.equal(dots.children.length,0);assert.equal(controls.img.src,'/foreign');
  controls.img.naturalWidth=1280;controls.img.naturalHeight=720;controls.img.emit('load');
  assert.ok(parseFloat(controls.img.style.width) <= 985 * .96 - 34);
  viewer.emit('click',{clientX:0,clientY:0});assert.equal(viewer.open,false);
});
