import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { runtimeFixture, projectId } from './runtime-fixture.mjs';
import { issueLocalTicket, verifyLocalTicket, parseLocalUri } from '../src/local-ticket.js';
import { localCatalog } from '../src/local-launch.js';
import { localCopy } from '../src/local-launch-copy.js';
import client from '../src/local-launch-client.js';
import { validateConfig } from '../local-launcher/config.mjs';
import { exportCatalog } from '../local-launcher/catalog.mjs';
import { launchLocal } from '../local-launcher/index.mjs';
import { LocalDocker } from '../local-launcher/docker.mjs';

const keys = await crypto.subtle.generateKey({ name:'ECDSA', namedCurve:'P-256' }, true, ['sign','verify']);
const privateKey = await crypto.subtle.exportKey('jwk',keys.privateKey), publicKey = await crypto.subtle.exportKey('jwk',keys.publicKey);
const issuer = 'https://portal.example.com', endpoint = `/api/projects/${projectId}/local-launch`;
const note = Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,'Local demo']));
const display = { kind:'web', note, targets:['admin','chat'] };
const program = { executable:process.execPath, sha256:'a'.repeat(64), cwd:tmpdir(), args:[], files:[] };
const project = { title:'Braun', mode:'docker', timeout_seconds:5, containers:[{id:'b'.repeat(64),fingerprint:'c'.repeat(64)}], display,
  targets:{ admin:{open_url:'http://127.0.0.1:3010/',health_urls:['http://127.0.0.1:3010/']},
    chat:{open_url:'http://127.0.0.1:3011/#/auth',health_urls:['http://127.0.0.1:3011/'],readiness_program:program} } };
const ticket = target => issueLocalTicket(privateKey,projectId,'zh',issuer,undefined,target);
async function fixture(t) {
  const f = await runtimeFixture(); t.after(()=>f.sqlite.close());
  Object.assign(f.env,{LOCAL_LAUNCH_ENABLED:'true',LOCAL_LAUNCH_ISSUER:issuer,LOCAL_LAUNCH_PRIVATE_KEY:JSON.stringify(privateKey),
    LOCAL_LAUNCH_PROJECT_IDS:JSON.stringify([projectId]),LOCAL_LAUNCH_CATALOG:JSON.stringify({[projectId]:display})});
  return f;
}
async function config(t) {
  const directory = await mkdtemp(join(tmpdir(),'braun-targets-')); t.after(()=>rm(directory,{recursive:true,force:true}));
  return {version:1,issuer,public_key:publicKey,docker_path:process.execPath,state_path:join(directory,'state.sqlite'),
    context:{name:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'},projects:{[projectId]:structuredClone(project)}};
}
const progress = async () => ({url:'http://127.0.0.1:9999/status/',set(){},close(){}});

test('admin pages render two localized entry points; visitors see an account prompt without launch permissions',async t=>{
  const f=await fixture(t);
  for(const lang of ['zh','en','ja','fr']) {
    const html=await (await f.call(`/${lang}/projects/${projectId}/`,{},'owner')).text();
    assert.match(html,/data-local-targets=/);
    assert.match(html,new RegExp(`<a class="button" data-local-setup href="/${lang}/local-launch/setup/">${localCopy[lang].setup}</a></div><p role="status"`));
    for(const target of ['admin','chat']) {assert.ok(html.includes(localCopy[lang].targets[target]));assert.match(html,new RegExp(`data-local-target="${target}"`));}
    assert.doesNotMatch(html,/127\.0\.0\.1|3010|3011|readiness_program|private_key/);
  }
  const guest=await (await f.call(`/zh/projects/${projectId}/`)).text();
  assert.doesNotMatch(guest,/data-local-targets=|data-local-target=/);
  assert.match(guest,/启动本地管理端/);assert.match(guest,/启动本地聊天端/);
  assert.match(guest,/当前登录的是访客账号/);assert.match(guest,/guest@example.com/);
  assert.match(guest,/切换管理员账号/);assert.equal((guest.match(/type="button" disabled/g)||[]).length,2);
  assert.doesNotMatch(guest,/在线体验尚未开放|yaqi-local:/);
  assert.equal((await f.post(endpoint,{target:'admin'})).status,403);
  f.env.LOCAL_LAUNCH_ENABLED='false';
  assert.doesNotMatch(await (await f.call(`/zh/projects/${projectId}/`,{},'owner')).text(),/data-local-targets=/);
});

test('switching accounts revokes only the current session and returns to local sign-in with the project preserved',async t=>{
  const f=await fixture(t);
  assert.equal((await f.post('/zh/logout/',{csrf:'wrong',next:`/zh/projects/${projectId}/`})).status,403);
  assert.equal((await f.call(`/zh/projects/${projectId}/`)).status,200);
  const response=await f.post('/zh/logout/',{next:`/zh/projects/${projectId}/`});
  assert.equal(response.status,303);assert.equal(response.headers.get('Location'),`/zh/login/?next=${encodeURIComponent(`/zh/projects/${projectId}/`)}`);
  assert.match(response.headers.get('Set-Cookie'),/Max-Age=0/);
  assert.equal((await f.call(`/zh/projects/${projectId}/`)).status,404);
  assert.equal((await f.call(`/api/projects/${projectId}/runtime`)).status,401);
  assert.equal((await f.call(`/zh/projects/${projectId}/`,{},'owner')).status,200);
  const malicious=await f.post('/zh/logout/',{next:'https://foreign.example/'},'other');
  assert.equal(malicious.headers.get('Location'),'/zh/login/?next=%2Fzh%2Fprojects%2F');
});

test('target signing is administrator-only and rejects missing, foreign and cross-origin targets',async t=>{
  const f=await fixture(t);
  for(const target of ['admin','chat']) {
    const response=await f.post(endpoint,{target},'owner');assert.equal(response.status,200);
    const claims=await verifyLocalTicket(parseLocalUri((await response.json()).uri),publicKey,issuer);
    assert.equal(claims.target,target);
  }
  for(const fields of [{},{target:'shell'},{target:'http://127.0.0.1:9000/'}]) assert.equal((await f.post(endpoint,fields,'owner')).status,400);
  assert.equal((await f.call(endpoint,{method:'POST',headers:{Origin:'https://foreign.example'},body:new URLSearchParams({csrf:f.sessions.owner.csrf_token,target:'admin'})},'owner')).status,403);
  f.env.LOCAL_LAUNCH_CATALOG=JSON.stringify({[projectId]:{kind:'web',note}});
  assert.equal((await f.post(endpoint,{target:'admin'},'owner')).status,400);
  assert.equal((await f.post(endpoint,{},'owner')).status,200);
});

test('signed targets cannot be changed, extended, expired or replaced with an unsigned default',async()=>{
  const original=await issueLocalTicket(privateKey,projectId,'zh',issuer,1000,'chat');
  const [head,body,signature]=original.split('.'), claims=JSON.parse(Buffer.from(body,'base64url'));
  const changed=Buffer.from(JSON.stringify({...claims,target:'admin'})).toString('base64url');
  await assert.rejects(verifyLocalTicket(`${head}.${changed}.${signature}`,publicKey,issuer,1030),/ticket/);
  await assert.rejects(verifyLocalTicket(original,publicKey,issuer,1060),/ticket/);
  await assert.rejects(issueLocalTicket(privateKey,projectId,'zh',issuer,1000,'command'),/ticket/);
  assert.equal((await verifyLocalTicket(await issueLocalTicket(privateKey,projectId,'zh',issuer,1000),publicKey,issuer,1030)).target,undefined);
});

test('private target validation and public export reject unsafe destinations and leak no runtime information',async t=>{
  const cfg=await config(t);validateConfig(cfg);
  cfg.projects[projectId].timeout_seconds=600;validateConfig(cfg);
  const exported=exportCatalog(cfg);assert.deepEqual(localCatalog(exported)[projectId],display);
  assert.doesNotMatch(JSON.stringify(exported),/3010|3011|docker_path|readiness_program|executable/);
  for(const change of [p=>delete p.targets.chat,p=>p.targets.admin.open_url='https://foreign.example/',p=>p.targets.admin.command='start',p=>p.open_url='http://127.0.0.1:3010/',p=>p.timeout_seconds=601]) {
    const bad=structuredClone(cfg);change(bad.projects[projectId]);assert.throws(()=>validateConfig(bad));
  }
  for(const targets of [['admin','admin'],['admin','shell'],[],{}]) assert.deepEqual(localCatalog({LOCAL_LAUNCH_CATALOG:JSON.stringify({[projectId]:{...display,targets}})}),{});
});

test('administration skips model warmup, chat requires it, and both resolve to their own destinations',async t=>{
  const cfg=await config(t),calls=[];
  const docker=new LocalDocker(cfg,{fetch:async()=>new Response('ok'),verifyReadiness:async()=>calls.push('verify'),runReadiness:async()=>calls.push('models')});
  docker.startContainers=async()=>calls.push('containers');
  for(const target of ['admin','chat']) {
    calls.length=0;
    const result=await launchLocal(`yaqi-local://launch?ticket=${await ticket(target)}`,cfg,{docker,openBrowser:async()=>{},statusServer:progress});
    assert.equal(result.state,'ready');assert.equal(result.url,project.targets[target].open_url);
    assert.deepEqual(calls,target==='admin'?['containers']:['verify','containers','models']);
  }
  let count=0;
  const dependencies={docker:{launch:async()=>{count++;}},openBrowser:async()=>{},statusServer:progress};
  assert.equal((await launchLocal(`yaqi-local://launch?ticket=${await ticket()}`,cfg,dependencies)).error,'ticket');
  const noTargets=structuredClone(cfg);noTargets.projects[projectId]={title:'Old project',mode:'open',timeout_seconds:5,...project.targets.admin};
  assert.equal((await launchLocal(`yaqi-local://launch?ticket=${await ticket('admin')}`,noTargets,dependencies)).error,'ticket');assert.equal(count,0);
});

test('both entry points share the project lock, queue without overlapping work and reject ticket replay',async t=>{
  const cfg=await config(t);let finish,entered;
  const started=new Promise(resolve=>entered=resolve);
  const uri=`yaqi-local://launch?ticket=${await ticket('admin')}`;
  const dependencies={openBrowser:async()=>{},statusServer:progress,docker:{launch:async p=>{entered();await new Promise(resolve=>finish=resolve);return p.open_url;}}};
  const first=launchLocal(uri,cfg,dependencies);await started;
  let queued=0;
  const waiting=await launchLocal(`yaqi-local://launch?ticket=${await ticket('chat')}`,cfg,{...dependencies,
    statusServer:async()=>({...await progress(),set(stage){if(stage==='queued')queued++;}}),
    sleep:async()=>{finish();assert.equal((await first).state,'ready');},
    docker:{launch:async p=>p.open_url},
  });
  assert.equal(queued,1);assert.equal(waiting.state,'ready');assert.equal(waiting.url,project.targets.chat.open_url);
  assert.equal((await launchLocal(uri,cfg,dependencies)).error,'ticket');
  dependencies.docker.launch=async()=>{throw new Error('model_missing');};
  const failed=await launchLocal(`yaqi-local://launch?ticket=${await ticket('chat')}`,cfg,dependencies);
  assert.equal(failed.state,'failed');assert.equal(failed.error,'model_missing');assert.equal(failed.url,undefined);
});

test('a queued target has a deadline and never starts services while the project remains locked',async t=>{
  const cfg=await config(t);let clock=Date.now(),calls=0;
  t.mock.method(Date,'now',()=>clock);
  const firstUri=`yaqi-local://launch?ticket=${await ticket('admin')}`;
  let finish,entered;
  const enteredPromise=new Promise(resolve=>entered=resolve);
  const first=launchLocal(firstUri,cfg,{statusServer:progress,openBrowser:async()=>{},docker:{launch:async p=>{entered();await new Promise(resolve=>finish=resolve);return p.open_url;}}});
  await enteredPromise;
  const states=[];
  const second=await launchLocal(`yaqi-local://launch?ticket=${await ticket('chat')}`,cfg,{openBrowser:async()=>{},
    statusServer:async()=>({...await progress(),set(stage){states.push(stage);}}),
    sleep:async()=>{clock+=5001;},docker:{launch:async()=>{calls++;}},
  });
  assert.equal(second.error,'busy');assert.equal(calls,0);assert.ok(states.includes('queued'));assert.equal(second.url,undefined);
  finish();assert.equal((await first).state,'ready');
});

test('waiting for a shared startup is bounded and opens its progress page only once',async t=>{
  const cfg=await config(t);let finish,entered,opened=0,current=Date.now();
  const started=new Promise(resolve=>entered=resolve);
  const first=launchLocal(`yaqi-local://launch?ticket=${await ticket('admin')}`,cfg,{openBrowser:async()=>{},statusServer:progress,
    docker:{launch:async p=>{entered();await new Promise(resolve=>finish=resolve);return p.open_url;}}});
  await started;t.mock.method(Date,'now',()=>current);
  const waiting=await launchLocal(`yaqi-local://launch?ticket=${await ticket('chat')}`,cfg,{openBrowser:async()=>opened++,statusServer:progress,
    sleep:async()=>{current+=6000;},docker:{launch:async()=>{throw new Error('must not overlap');}}});
  assert.equal(waiting.state,'failed');assert.equal(waiting.error,'busy');assert.equal(opened,1);
  finish();assert.equal((await first).state,'ready');
});

function browser(fetcher) {
  const links=['admin','chat'].map(target=>({dataset:{localTarget:target},attributes:{},events:{},
    addEventListener(name,fn){this.events[name]=fn;},setAttribute(name,value){this.attributes[name]=value;},getAttribute(name){return this.attributes[name];},removeAttribute(name){delete this[name];}}));
  const status={},retry={hidden:true,addEventListener(_name,fn){this.click=fn;}},timers=[],events={};
  const panel={dataset:{localTargets:endpoint,csrf:'token',lang:'zh',working:'working',ready:'ready',sent:'sent',error:'error',expired:'expired'},
    querySelectorAll:()=>links,querySelector:key=>key==='[role=status]'?status:retry};
  const document={hidden:false,querySelectorAll:selector=>selector==='[data-local-targets]'?[panel]:[],addEventListener(name,fn){events[name]=fn;}};
  runInNewContext(client,{document,fetch:fetcher,URLSearchParams,Date,AbortSignal,setTimeout(fn,ms){const timer={fn,ms};timers.push(timer);return timer;},clearTimeout(timer){if(timer)timer.cleared=true;}});
  return {links,status,retry,timers,document,events};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const response=()=>Response.json({uri:'yaqi-local://launch?ticket=a.b.c',expires_at:Math.floor(Date.now()/1000)+60});

test('browser prepares both signed links before a real click; refresh never navigates or auto-clicks',async()=>{
  const calls=[],b=browser(async(_url,options)=>{calls.push(options);return response();});await flush();
  assert.equal(b.status.textContent,'ready');assert.deepEqual(calls.map(o=>o.body.get('target')),['admin','chat']);
  assert.ok(calls.every(o=>o.body.get('csrf')==='token'&&o.credentials==='same-origin'));
  for(const link of b.links) {assert.match(link.href,/^yaqi-local:/);assert.equal(link.tabIndex,0);}
  let prevented=0;b.links[0].events.click({preventDefault(){prevented++;}});assert.equal(prevented,0);assert.equal(b.status.textContent,'sent');
  assert.match(b.links[0].href,/^yaqi-local:/); // Native navigation still has its destination during the click.
  assert.ok(b.timers.some(timer=>timer.ms===0));
  b.document.hidden=true;b.events.visibilitychange();assert.ok(b.links.every(link=>link.href===undefined));
  b.document.hidden=false;b.events.visibilitychange();await flush();assert.equal(b.status.textContent,'ready');
});

test('failed, unsafe or expired link preparation keeps both buttons disabled and permits retry',async()=>{
  for(const result of [()=>new Response('',{status:401}),()=>Response.json({uri:'javascript:alert(1)',expires_at:Math.floor(Date.now()/1000)+60}),()=>Response.json({uri:'yaqi-local://launch?ticket=a.b.c',expires_at:1})]) {
    let bad=true;const b=browser(async()=>bad?result():response());await flush();
    assert.equal(b.status.textContent,'error');assert.ok(b.links.every(link=>link.href===undefined&&link.getAttribute('aria-disabled')==='true'));
    let prevented=false;b.links[0].events.click({preventDefault(){prevented=true;}});assert.equal(prevented,true);await flush();
    bad=false;await b.retry.click();assert.equal(b.status.textContent,'ready');
  }
});
