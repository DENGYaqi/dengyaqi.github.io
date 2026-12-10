import assert from 'node:assert/strict';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {runtimeFixture,projectId} from './runtime-fixture.mjs';
import {localLaunchPanel} from '../src/local-launch.js';
import detailsClient from '../src/project-details-client.js';
import localClient from '../src/local-launch-client.js';

test('public case studies preserve administrator launch controls, escape text and reject foreign media',async()=>{
  const f=await runtimeFixture(),own=crypto.randomUUID(),foreign=crypto.randomUUID(),other=crypto.randomUUID();
  f.addProject(other,'other');
  f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,?,?)').run(own,projectId,'own.webp','image/webp',0,'');
  f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,?,?)').run(foreign,other,'foreign.webp','image/webp',0,'');
  Object.assign(f.env,{LOCAL_LAUNCH_ENABLED:'true',LOCAL_LAUNCH_PROJECT_IDS:JSON.stringify([projectId]),LOCAL_LAUNCH_CATALOG:JSON.stringify({[projectId]:{kind:'web',targets:['admin','chat'],note:{zh:'说明',en:'Note',ja:'説明',fr:'Note'}}})});
  const translations=Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,{title:`Project ${lang}`,summary:'Old summary',body:'Old body',showcase:{type:'Web',platform:'PC',role:'Lead',stack:['Python']},detail:{intro:'<script>unsafe</script>',sections:[{title:'My work',text:'Built the application',media_ids:[own,foreign,own]}],scope:'Demonstration data'}}]));
  f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations),projectId);
  for(const lang of ['zh','en','ja','fr']){
    const path=`/${lang}/projects/${projectId}/`;
    const visitor=await f.call(path,{},null);
    assert.equal(visitor.status,200);
    assert.doesNotMatch(await visitor.text(),/Old body|data-local-target=|data-local-launch=|name="csrf"|\/logout\//);
    const result=await f.call(path,{},'owner'),html=await result.text();
    assert.equal(result.headers.get('Cache-Control'),'private, no-store');
    assert.match(result.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
    assert.match(html,/data-project-article/);assert.match(html,/&lt;script&gt;unsafe&lt;\/script&gt;/);
    assert.match(html,/<figcaption>/);assert.match(html,/<h2>My work<\/h2>/);assert.doesNotMatch(html,/project-report/);
    assert.match(html,/<p class="project-tech">Python<\/p>/);
    assert.ok(html.indexOf('src="/media/'+own+'"')<html.indexOf('<h2>My work</h2>'),'Ordinary case studies preserve their opening screenshot');
    assert.doesNotMatch(html,/Old summary|Old body|foreign.webp/);
    assert.equal((html.match(new RegExp(`src="/media/${own}"`,'g'))||[]).length,1);
    assert.ok(!html.includes(`/media/${foreign}`));
    const launch=localLaunchPanel(projectId,f.sessions.owner,lang,f.env);
    const explanation='<div class="project-launch-note"><p>Demonstration data</p></div>';
    assert.ok(html.includes(launch.replace('</p>', () => '</p>'+explanation)));
    assert.doesNotMatch(html,/project-scope|<aside/);
    assert.equal((html.match(/Demonstration data/g)||[]).length,1);
    assert.ok(html.indexOf(explanation)<html.indexOf('data-local-target="admin"'));
    assert.match(html,/data-project-dialog="setup"/);
    assert.equal((html.match(/src="\/local-launch.js"/g)||[]).length,1);
    const setup=await f.call(`/${lang}/local-launch/setup/`,{},'owner');
    assert.equal(setup.status,200);assert.match(await setup.text(),/data-setup-article/);
    assert.equal((await f.call(`/${lang}/local-launch/setup/`)).status,403);
    const list=await(await f.call(`/${lang}/projects/`,{},'owner')).text();
    assert.match(list,/data-project-detail/);assert.match(list,/data-project-dialog/);
    assert.match(list,/data-project-close[^>]*><span aria-hidden="true">×<\/span>/);
    assert.doesNotMatch(list,/data-image-size|data-image-dots|image-toolbar/);
    assert.equal((list.match(/ data-project-detail>/g)||[]).length,2,'Only migrated projects open the modal');
    assert.match(list,/src="\/project-details.js"/);assert.match(list,/src="\/local-launch.js"/);
  }
  for(const tr of Object.values(translations))tr.detail.intro='';
  f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations),projectId);
  assert.match(await(await f.call(`/zh/projects/${projectId}/`,{},'owner')).text(),/<p class="project-intro"><\/p>/,'Ordinary case studies retain their legacy empty introduction');
  f.sqlite.prepare("UPDATE projects SET status='draft' WHERE id=?").run(projectId);
  assert.equal((await f.call(`/zh/projects/${projectId}/`)).status,404);
  assert.equal((await f.call(`/zh/projects/${projectId}/`,{},'owner')).status,200);
});

const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('business opening keeps two paragraphs before each owned image and stays ahead of the technical content',async t=>{
  const f=await runtimeFixture();t.after(()=>f.sqlite.close());
  const ids=Array.from({length:4},()=>crypto.randomUUID()),foreign=crypto.randomUUID(),other=crypto.randomUUID();f.addProject(other,'other');
  for(const id of ids)f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(id,projectId,id,'image/png','');
  f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(foreign,other,foreign,'image/png','');
  const translations=Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,{title:'Business',body:'Legacy',showcase:{stack:['FastAPI']},detail:{presentation:'report',intro:'Platform introduction',captions:{[ids[0]]:'Diagram description for accessibility'},lead_sections:ids.slice(0,3).map((id,i)=>({title:'Business group '+i,text:'First paragraph '+i+'\n\nSecond paragraph '+i,media_ids:[id,foreign]})),sections:[{title:'Technical implementation',text:'Existing technical copy',media_ids:[ids[3]]}]}}]));
  f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations),projectId);
  for(const lang of ['zh','en','ja','fr']){
    const result=await f.call(`/${lang}/projects/${projectId}/`,{},'owner'),html=await result.text();assert.equal(result.status,200);
    assert.match(html,/class="project-detail project-report"/);assert.doesNotMatch(html,/<figcaption>|<h2>/);assert.match(html,/alt="Diagram description for accessibility"/);
    let previous=-1;
    for(const [index,id] of ids.slice(0,3).entries()){
      const text=html.indexOf('<p>First paragraph '+index+'</p><p>Second paragraph '+index+'</p>'),image=html.indexOf('src="/media/'+id+'"');
      assert.ok(previous<text&&text<image);previous=image;
      assert.equal((html.match(new RegExp('src="/media/'+id+'"','g'))||[]).length,1);
    }
    assert.ok(!html.includes('class="project-tech"'));assert.ok(previous<html.indexOf('Platform introduction'));
    assert.ok(html.indexOf('Existing technical copy')<html.indexOf('src="/media/'+ids[3]+'"'),'Report images follow their own text instead of being hoisted');
    assert.match(html,new RegExp('<section class="project-chapter"><p>Existing technical copy</p><figure[^]*?src="/media/'+ids[3]+'"'));
    assert.ok(!html.includes('/media/'+foreign));
  }
  f.env.MEDIA={get:async()=>({body:'image'})};assert.equal((await f.call('/media/'+ids[0],{},null)).status,200);
  f.sqlite.prepare("UPDATE projects SET experience_keys='[\"ai_rd_lead\"]' WHERE id=?").run(projectId);
  assert.equal((await f.call('/media/'+ids[0],{},null)).status,404);assert.equal((await f.call('/media/'+ids[0])).status,404);
  for(const tr of Object.values(translations))tr.detail.intro='';
  f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations),projectId);
  const withoutIntro=await(await f.call(`/zh/projects/${projectId}/`,{},'owner')).text();
  assert.doesNotMatch(withoutIntro,/class="project-intro"/,'An omitted report introduction does not leave an empty paragraph');
});
test('legacy confidential case studies show their scope without startup or nonexistent demo invitations',async t=>{
  const f=await runtimeFixture();t.after(()=>f.sqlite.close());f.env.LAUNCH_ENABLED='false';
  const ids=['d2755fa2-c2e9-4436-af47-460f29b575d8','72bd06d1-33dc-42c4-a6dc-f2befb8bc4cd','de6f9d07-4e77-4954-b941-e5ff6de00141'];
  const translations=Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,{title:'Confidential',summary:'Summary',body:'Body',detail:{presentation:'report',intro:'',sections:[],scope:'Confidential; no startup provided.'}}]));
  for(const id of ids){
    f.sqlite.prepare("INSERT INTO projects (id,status,sort_order,translations,experience_keys,education_keys,created_at,updated_at) VALUES (?,'published',0,?,'[]','[]','','')").run(id,JSON.stringify(translations));
    for(const lang of ['zh','en','ja','fr']){
      const result=await f.call(`/${lang}/projects/${id}/`,{},'owner'),html=await result.text();
      assert.equal(result.status,200);assert.match(html,/Confidential; no startup provided\./);
      const label={zh:'无源码',en:'no source code available',ja:'ソースコードなし',fr:'code source indisponible'}[lang];
      assert.ok(html.indexOf(label)>0 && html.indexOf(label)<html.indexOf('Confidential; no startup provided.'));
      assert.doesNotMatch(html,/class="launch-panel"|\/api\/projects\/[^/]+\/launch|data-local-launch=/);
      assert.equal((await f.call(`/${lang}/projects/${id}/`,{},null)).status,404);
    }
  }
});

test('confidential cards preserve their presentation and distinguish unavailable from private source code',async t=>{
  const f=await runtimeFixture();
  t.after(()=>f.sqlite.close());
  const ids=['2bb8a5ae-b497-4c45-a279-50ee19109b70','2b8eb971-4a53-42c9-ab14-7c8cc464add3','43a4da5e-4e57-40e8-be84-4ce80ce29dd3','62e6cdbd-6489-4f96-aa81-9206a8fee920','996a48dd-8852-4f7c-bd5b-0e36b8d9ac39','1e6295f5-9be4-4a46-9a39-750ab34f74b0','2e620cce-393f-4d4f-bd53-927a56985c98','295ed9f8-e686-470a-a8f8-b74762f079ce','d2755fa2-c2e9-4436-af47-460f29b575d8','72bd06d1-33dc-42c4-a6dc-f2befb8bc4cd','de6f9d07-4e77-4954-b941-e5ff6de00141'];
  const translations=(note,cover)=>JSON.stringify(Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,{title:`Project ${lang}`,summary:'Summary',body:'Description',showcase:{note,cover_media_id:cover,description:cover?'Original public introduction':''}}])));
  f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(translations('Remove status note'),projectId);
  const covers=ids.map(()=>crypto.randomUUID());
  for(const [index,id] of ids.entries()){
    f.sqlite.prepare("INSERT INTO projects (id,status,sort_order,translations,experience_keys,education_keys,created_at,updated_at) VALUES (?,'published',0,?,'[]','[]','','')").run(id,translations('保密项目，不提供启动',covers[index]));
    f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(covers[index],id,`${covers[index]}.webp`,'image/webp','');
  }
  for(const lang of ['zh','en','ja','fr']){
    const html=await(await f.call(`/${lang}/projects/`)).text();
    assert.doesNotMatch(html,/showcase-note|Remove status note|保密项目，不提供启动/);
    const label={zh:'保密项目',en:'Confidential project',ja:'機密プロジェクト',fr:'Projet confidentiel'}[lang];
    assert.equal((html.match(new RegExp(`<button class="showcase-link" type="button" disabled>${label}</button>`,'g'))||[]).length,ids.length);
    assert.equal((html.match(/Original public introduction/g)||[]).length,ids.length);
    const variants={zh:['无源码','无公开源码'],en:['no source code available','source code is not public'],ja:['ソースコードなし','ソースコード非公開'],fr:['code source indisponible','code source non public']}[lang];
    for(const who of [null,'guest','owner']){
      const visible=await(await f.call(`/${lang}/projects/`,{},who)).text();
      const notes=[...visible.matchAll(/<p class="project-confidential-note">(.*?)<\/p>/g)].map(match=>match[1]);
      assert.equal(notes.length,11);
      assert.equal(notes.filter(note=>note.includes(variants[0])).length,3);
      assert.equal(notes.filter(note=>note.includes(variants[1])).length,8);
    }
    const full=await(await f.call(`/${lang}/projects/${ids[0]}/`,{},'owner')).text();
    assert.ok(full.includes(variants[1]),'The non-report detail layout also explains private source code');
    for(const cover of covers)assert.ok(html.includes(`src="/media/${cover}"`));
    for(const id of ids)assert.ok(!html.includes(`/${lang}/projects/${id}/`));
    assert.ok(html.includes(`/${lang}/projects/${projectId}/`));
  }
});
class Element extends EventTarget {
  dataset={};children=[];attributes={};hidden=false;isConnected=true;
  setAttribute(k,v){this.attributes[k]=v;}
  replaceChildren(...children){this.children=children;}
  append(child){this.children.push(child);}
  focus(){this.focused=true;}
  showModal(){this.open=true;}
  close(){this.open=false;this.dispatchEvent(new Event('close'));}
  emit(type,props={}){const e=new Event(type,{cancelable:true});for(const [key,value]of Object.entries(props))Object.defineProperty(e,key,{value});this.dispatchEvent(e);return e;}
  getBoundingClientRect(){return{left:20,right:900,top:20,bottom:700};}
}
test('detail modal loads only its article, handles failures and stale requests, restores origin and scroll',async()=>{
  const doc=new Element(),dialog=new Element(),content=new Element(),status=new Element(),fallback=new Element(),close=new Element();
  dialog.dataset={loading:'Loading',error:'Error'};
  dialog.querySelector=s=>({'[data-project-content]':content,'[role=status]':status,'[data-project-fallback]':fallback,'[data-project-close]':close})[s];
  doc.querySelectorAll=()=>[dialog];doc.importNode=x=>x;
  let restored,loaded=0;const pending=[],win={scrollX:0,scrollY:850,scrollTo:(...args)=>restored=args};
  doc.addEventListener('project-detail-loaded',()=>loaded++);
  class Parser{parseFromString(text){return{querySelector:()=>text==='good'?{dataset:{title:'Project'}}:null};}}
  runInNewContext(detailsClient,{document:doc,window:win,location:{origin:'https://portal.example.com'},fetch:(url,options)=>new Promise(resolve=>pending.push({resolve,options})),DOMParser:Parser,URL,Event,CustomEvent,AbortController,AbortSignal});
  const link=new Element();link.href=`https://portal.example.com/zh/projects/${projectId}/`;link.closest=()=>link;
  doc.emit('click',{target:link,ctrlKey:true});assert.equal(pending.length,0);
  doc.emit('click',{target:link});assert.ok(dialog.open);assert.ok(close.focused);assert.equal(status.textContent,'Loading');
  const result=text=>({ok:true,url:link.href,text:async()=>text});
  pending[0].resolve(result('good'));await flush();assert.equal(content.children.length,1);assert.equal(loaded,1);assert.ok(status.hidden);
  close.emit('click');assert.ok(!dialog.open);assert.equal(content.children.length,0);assert.ok(link.focused);assert.deepEqual(restored,[0,850]);
  doc.emit('click',{target:link});pending[1].resolve(result('login'));await flush();assert.equal(status.textContent,'Error');assert.ok(!fallback.hidden);dialog.close();
  doc.emit('click',{target:link});dialog.close();doc.emit('click',{target:link});
  pending[2].resolve(result('good'));await flush();assert.equal(content.children.length,0);
  pending[3].resolve(result('good'));await flush();assert.equal(content.children.length,1);
  dialog.emit('click',{target:dialog,clientX:0,clientY:0});assert.ok(!dialog.open);
});

test('setup opens above project details, preserves the project and fails closed on denied access',async()=>{
  const doc=new Element(),dialogs=['project','setup'].map(kind=>{
    const d=new Element();d.dataset={projectDialog:kind,loading:'Loading',error:'Error'};
    d.controls=Object.fromEntries(['[data-project-content]','[role=status]','[data-project-fallback]','[data-project-close]'].map(key=>[key,new Element()]));
    d.querySelector=key=>d.controls[key];return d;
  });
  doc.querySelectorAll=()=>dialogs;doc.importNode=x=>x;
  const pending=[];
  class Parser{parseFromString(kind){return{querySelector:selector=>selector===(kind==='setup'?'[data-setup-article]':'[data-project-article]')?{dataset:{title:kind}}:null};}}
  runInNewContext(detailsClient,{document:doc,window:{scrollX:0,scrollY:700,scrollTo(){}},location:{origin:'https://portal.example.com'},fetch:(url)=>new Promise(resolve=>pending.push({url,resolve})),DOMParser:Parser,URL,Event,CustomEvent,AbortController,AbortSignal});
  const link=(selector,path)=>{const l=new Element();l.href='https://portal.example.com'+path;l.closest=s=>s===selector?l:null;return l;};
  const project=link('[data-project-detail]',`/zh/projects/${projectId}/`),setup=link('[data-local-setup]','/zh/local-launch/setup/');
  doc.emit('click',{target:project});pending[0].resolve({ok:true,url:project.href,text:async()=>'project'});await flush();
  dialogs[0].scrollTop=420;
  doc.emit('click',{target:setup});pending[1].resolve({ok:true,url:setup.href,text:async()=>'setup'});await flush();
  assert.ok(dialogs.every(d=>d.open));assert.equal(dialogs[1].attributes['aria-label'],'setup');
  dialogs[1].controls['[data-project-close]'].emit('click');
  assert.ok(dialogs[0].open);assert.equal(dialogs[0].scrollTop,420);assert.equal(dialogs[0].controls['[data-project-content]'].children.length,1);assert.ok(setup.focused);
  doc.emit('click',{target:setup});pending[2].resolve({ok:false,url:setup.href,text:async()=>'denied'});await flush();
  assert.equal(dialogs[1].controls['[role=status]'].textContent,'Error');assert.ok(!dialogs[1].controls['[data-project-fallback]'].hidden);assert.ok(dialogs[0].open);
});

test('access requests submit inside the dialog, retain errors, prevent duplicate submits and restore the original location',async()=>{
  const doc=new Element(),dialog=new Element(),content=new Element(),status=new Element(),fallback=new Element(),close=new Element();
  dialog.dataset={projectDialog:'request',loading:'Loading request',error:'Request unavailable'};
  dialog.querySelector=s=>({'[data-project-content]':content,'[role=status]':status,'[data-project-fallback]':fallback,'[data-project-close]':close})[s];
  doc.querySelectorAll=()=>[dialog];doc.importNode=x=>x;
  const pending=[];let restored;
  class Parser{parseFromString(text){return{querySelector:s=>s==='[data-request-article]'?{dataset:{title:'Request'},state:text}:null};}}
  runInNewContext(detailsClient,{document:doc,window:{scrollX:0,scrollY:1250,scrollTo:(...args)=>restored=args},location:{origin:'https://portal.example.com'},fetch:(url,options)=>new Promise((resolve,reject)=>pending.push({url,options,resolve,reject})),DOMParser:Parser,URL,URLSearchParams,FormData:class{constructor(form){this.fields=form.fields;}[Symbol.iterator](){return this.fields[Symbol.iterator]();}},Event,CustomEvent,AbortController,AbortSignal});
  const link=new Element();link.href='https://portal.example.com/zh/request-access/?next=%2Fzh%2Fprojects%2F';link.closest=s=>s==='[data-request-access]'?link:null;
  doc.emit('click',{target:link});assert.ok(dialog.open);assert.ok(close.focused);
  const reply=(state,status=200)=>({ok:status===200,status,url:link.href,text:async()=>state});
  pending[0].resolve(reply('form'));await flush();assert.equal(content.children[0].state,'form');
  const form=new Element(),button=new Element();form.action='https://portal.example.com/zh/request-access/';form.matches=s=>s==='[data-request-form]';form.querySelector=()=>button;
  form.fields=[['email','review@example.com'],['reason','Review request'],['csrf','form-token'],['project_id','one'],['project_id','two']];
  dialog.emit('submit',{target:form});dialog.emit('submit',{target:form});
  assert.equal(pending.length,2);assert.equal(button.disabled,true);
  assert.equal(pending[1].options.method,'POST');assert.equal(pending[1].options.credentials,'same-origin');
  assert.deepEqual(pending[1].options.body.getAll('project_id'),['one','two']);assert.equal(pending[1].options.body.get('csrf'),'form-token');
  pending[1].resolve(reply('validation',400));await flush();assert.ok(dialog.open);assert.equal(content.children[0].state,'validation');assert.equal(button.disabled,false);
  dialog.emit('submit',{target:form});pending[2].reject(new Error('offline'));await flush();
  assert.equal(content.children[0].state,'validation');assert.equal(status.textContent,'Request unavailable');assert.equal(status.hidden,false);assert.equal(button.disabled,false);
  dialog.emit('submit',{target:form});pending[3].resolve(reply('csrf-refresh',403));await flush();assert.equal(content.children[0].state,'csrf-refresh');
  dialog.emit('submit',{target:form});pending[4].resolve(reply('received'));await flush();assert.equal(content.children[0].state,'received');assert.ok(dialog.open);
  close.emit('click');assert.equal(content.children.length,0);assert.ok(link.focused);assert.deepEqual(restored,[0,1250]);
});

test('launch controls initialize on modal load and stop refreshing after the modal is removed',async()=>{
  const doc=new Element(),events=[],timers=[];doc.hidden=false;doc.querySelectorAll=()=>[];
  const status={},retry=new Element(),links=['admin','chat'].map(target=>{
    const l=new Element();l.dataset.localTarget=target;l.removeAttribute=k=>delete l[k];l.getAttribute=k=>l.attributes[k];return l;
  });
  const panel={dataset:{localTargets:'/api/local',csrf:'test',lang:'zh',working:'Working',ready:'Ready'},querySelector:s=>s==='[role=status]'?status:retry,querySelectorAll:()=>links};
  const root={querySelectorAll:s=>s==='[data-local-launch]'?[]:[panel]};
  runInNewContext(localClient,{document:doc,fetch:async(_url,options)=>{events.push(options);return Response.json({uri:'yaqi-local://launch?ticket=a.b.c',expires_at:Math.floor(Date.now()/1000)+60});},URLSearchParams,Date,AbortSignal,setTimeout:(fn,ms)=>{const timer={fn,ms};timers.push(timer);return timer;},clearTimeout:t=>{if(t)t.cleared=true;}});
  assert.equal(events.length,0);doc.emit('project-detail-loaded',{detail:{root}});await flush();assert.equal(events.length,2);assert.equal(status.textContent,'Ready');
  doc.emit('project-detail-closed',{detail:{root}});assert.ok(timers.every(t=>t.cleared));assert.equal(panel.dataset.disposed,'true');
  doc.emit('visibilitychange');await flush();assert.equal(events.length,2);assert.ok(links.every(l=>!l.href));
});
