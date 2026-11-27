import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { BRAUN_ID, MODEL, MODEL_DIGEST, checkBraunReadiness } from '../local-launcher/braun-readiness.mjs';
import { containerNames, selectContainers, parseVars, patchLocalCatalog, prepareBraun, applyBraun } from '../local-launcher/configure-braun.mjs';
import { runReadiness, verifyReadiness, readinessErrors } from '../local-launcher/readiness.mjs';
import { LocalDocker } from '../local-launcher/docker.mjs';
import { validateConfig } from '../local-launcher/config.mjs';
import { localCatalog, localProjectEnabled, localLaunchPanel } from '../src/local-launch.js';
import { localCopy } from '../src/local-launch-copy.js';
import { createHash } from 'node:crypto';
import { launchLocal } from '../local-launcher/index.mjs';
import { issueLocalTicket } from '../src/local-ticket.js';
import { unstable_getVarsForDev } from 'wrangler';

const hash = value => createHash('sha256').update(value).digest('hex');
const other = '11111111-1111-4111-8111-111111111111';
const config = { project_id: BRAUN_ID, model: MODEL, model_digest: MODEL_DIGEST, ollama_path: resolve('ollama.exe'),
  ollama_sha256: 'a'.repeat(64), docker_path: resolve('docker.exe'), docker_context: 'desktop-linux', python_container_id: 'b'.repeat(64), model_timeout_seconds: 5 };
const tagResponse = () => Response.json({ models: [{ name: MODEL, digest: MODEL_DIGEST }] });
const good = { execute: async () => ({ stdout: 'BRAUN_BGE_READY\n' }), fetch: async url => url.endsWith('/api/tags') ? tagResponse() : Response.json({ done: true }) };

test('readiness verifies the existing digest and BGE before loading an empty prompt, without pulling', async () => {
  const calls = [];
  const result = await checkBraunReadiness(config, { ...good, fetch: async (url, options) => {
    calls.push([url, options]); return good.fetch(url, options);
  }, startOllama: () => { throw new Error('must not restart an existing daemon'); } });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls.map(call => new URL(call[0]).pathname), ['/api/tags', '/api/generate']);
  assert.deepEqual(JSON.parse(calls[1][1].body), { model: MODEL, prompt: '', stream: false, keep_alive: '5m' });
});

test('only explicit connection refusal starts the installed daemon; startup is reported', async () => {
  let requests = 0, starts = 0;
  const started = [];
  await checkBraunReadiness(config, { ...good, onStarted: pid => started.push(pid), startOllama: async (_c, report) => { starts++; report(123); },
    fetch: async url => { if (++requests === 1) throw new TypeError('refused', { cause: { code: 'ECONNREFUSED' } }); return good.fetch(url); } });
  assert.equal(starts, 1); assert.deepEqual(started, [123]);
  for (const code of ['EACCES','ETIMEDOUT']) await assert.rejects(checkBraunReadiness(config, {
    ...good, fetch: async () => { throw new TypeError('blocked', { cause: { code } }); }, startOllama: () => { throw new Error('must not start'); },
  }), /model_unavailable/);
});

test('missing or changed generation models fail before warmup and embedding commands', async () => {
  for (const [models, error] of [[[], 'model_missing'], [[{name:MODEL,digest:'f'.repeat(64)}], 'model_mismatch']]) {
    await assert.rejects(checkBraunReadiness(config, { fetch: async () => Response.json({models}), execute: () => { throw new Error('must not execute'); } }), new RegExp(error));
  }
});

test('malformed model endpoints, unavailable embeddings and model timeouts are explicit failures', async () => {
  await assert.rejects(checkBraunReadiness(config, { ...good, fetch: async () => Response.json({ models: {} }) }), /model_unavailable/);
  await assert.rejects(checkBraunReadiness(config, { ...good, execute: async () => { throw new Error('missing files'); } }), /embedding_missing/);
  await assert.rejects(checkBraunReadiness(config, { ...good, fetch: async url => { if (url.endsWith('/api/tags')) return tagResponse(); throw new DOMException('timeout','TimeoutError'); } }), /model_timeout/);
});

test('the checker rejects foreign projects, remote destinations and model replacement', async () => {
  for (const changed of [{project_id:other},{model:'other'},{model_digest:'f'.repeat(64)},{python_container_id:'name'},{model_timeout_seconds:121}]) {
    await assert.rejects(checkBraunReadiness({...config,...changed},good), /config/);
  }
});

test('readiness subprocess failures retain started PIDs and expose only known error codes', async () => {
  const started = [], program = { executable:process.execPath,args:[],cwd:tmpdir() };
  await assert.rejects(runReadiness(program, 100, value => started.push(value), { execute: async () => {
    throw Object.assign(new Error('private command'), { stdout:'not json\n{"started_pid":42}\n{"started_pid":42}\n{"ok":false,"error":"model_missing"}\n' });
  }}), /model_missing/);
  assert.deepEqual(started,['native:42']);
  await assert.rejects(runReadiness(program,100,()=>{}, {execute:async()=>({stdout:'{"ok":false,"error":"private-path"}'})}), /health/);
  await assert.rejects(runReadiness(program,100,()=>{throw new SyntaxError('storage failure');}, {execute:async()=>({stdout:'{"started_pid":43}\n{"ok":true}'})}), /storage failure/);
});

test('artifact checks happen before any container starts; model failure prevents opening a healthy website', async () => {
  const steps=[], project={mode:'docker',timeout_seconds:5,readiness_program:{},open_url:'http://127.0.0.1:3011/',health_urls:['http://127.0.0.1:3011/']};
  const docker=new LocalDocker({},{verifyReadiness:async()=>steps.push('verify'),runReadiness:async()=>{steps.push('model');throw new Error('model_missing');},fetch:async()=>{throw new Error('website must not be accepted');}});
  docker.startContainers=async()=>steps.push('containers');
  await assert.rejects(docker.launch(project,()=>{},()=>{}),/model_missing/);
  assert.deepEqual(steps,['verify','containers','model']);
  docker.verifyReadiness=async()=>{throw new Error('artifact');};steps.length=0;
  await assert.rejects(docker.launch(project,()=>{},()=>{}),/artifact/);assert.deepEqual(steps,[]);
});

test('existing projects without a readiness program retain their launch behavior', async () => {
  const docker=new LocalDocker({},{fetch:async()=>new Response('ok'),verifyReadiness:()=>{throw new Error('unexpected');},runReadiness:()=>{throw new Error('unexpected');}});
  assert.equal(await docker.launch({mode:'open',timeout_seconds:5,open_url:'http://127.0.0.1:3011/',health_urls:['http://127.0.0.1:3011/']},()=>{},()=>{}),'http://127.0.0.1:3011/');
});

function infos() { return containerNames.map((name,index)=>({Name:'/'+name,Id:(index+1).toString(16).padStart(64,'0'),State:{Running:false},Config:{Labels:{'com.docker.compose.project':['braun-local-gateway','braun-python-api','braun-admin-api','braun-chat-api'].includes(name)?'braun-services':'braun-local'}},HostConfig:{PortBindings:{}},Mounts:name==='braun-python-api'?[{Type:'volume',Name:'braun_e2e_models',Destination:'/models',RW:false}]:[]})); }

test('registration accepts only the ten expected containers and the existing read-only model volume', () => {
  assert.equal(selectContainers(infos()).length,10);
  const bad=infos();bad[4].Config.Labels['com.docker.compose.project']='unrelated';assert.throws(()=>selectContainers(bad),/identity/);
  const mount=infos();mount[5].Mounts[0].RW=true;assert.throws(()=>selectContainers(mount),/read-only/);
  assert.throws(()=>selectContainers(infos().slice(1)),/ten/);
});

test('local catalog updates change only Braun, preserve credentials and keep confidential projects disabled', () => {
  const catalog={[BRAUN_ID]:{kind:'unavailable',note:Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,'old']))},[other]:{kind:'unavailable',note:Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,'confidential']))}};
  const text='LOCAL_LAUNCH_PRIVATE_KEY="secret-placeholder"\r\nOTHER_VAR="unchanged"\r\nLOCAL_LAUNCH_PROJECT_IDS="[]"\r\nLOCAL_LAUNCH_CATALOG='+JSON.stringify(JSON.stringify(catalog))+'\r\n';
  const entry={kind:'web',note:Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,'ready']))};
  const patched=patchLocalCatalog(text,entry),env=parseVars(patched);
  assert.equal(env.LOCAL_LAUNCH_PRIVATE_KEY,'secret-placeholder');assert.equal(env.OTHER_VAR,'unchanged');
  assert.deepEqual(localCatalog(env)[other],catalog[other]);assert.deepEqual(JSON.parse(env.LOCAL_LAUNCH_PROJECT_IDS),[BRAUN_ID]);
  assert.equal(localProjectEnabled(env,BRAUN_ID),true);assert.equal(localProjectEnabled(env,other),false);
  for(const lang of ['zh','en','ja','fr']) assert.match(localLaunchPanel(BRAUN_ID,{csrf_token:'test'},lang,env),new RegExp('/api/projects/'+BRAUN_ID+'/local-launch'));
});

async function directory(t) { const path=await mkdtemp(join(tmpdir(),'braun-launch-'));assert.ok(resolve(path).startsWith(resolve(tmpdir())+sep));t.after(()=>rm(path,{recursive:true,force:true}));return path; }
async function planFixture(t) {
  const root=await directory(t),runtime=join(root,'.local/runtime');await mkdir(runtime,{recursive:true});
  await writeFile(join(runtime,'java-local.properties'),'local-test.auth.enabled=true\n');await writeFile(join(runtime,'chat-login.json'),'{}');
  const dockerPath=join(root,'docker.exe'),ollamaPath=join(root,'ollama.exe');await writeFile(dockerPath,'docker');await writeFile(ollamaPath,'ollama');
  const launcherPath=join(root,'launcher.private.json'),devVarsPath=join(root,'.dev.vars');
  const before={version:1,issuer:'https://portal.example.com',public_key:{kty:'EC',crv:'P-256',x:'a'.repeat(43),y:'b'.repeat(43)},docker_path:dockerPath,state_path:join(root,'state.sqlite'),context:{name:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'},projects:{[BRAUN_ID]:{title:'Braun',mode:'unavailable'},[other]:{title:'Confidential',mode:'unavailable',reason:{zh:'保密，不处理'}}}};
  await writeFile(launcherPath,JSON.stringify(before));
  const catalog=Object.fromEntries([BRAUN_ID,other].map(id=>[id,{kind:'unavailable',note:Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,'unavailable']))}]));
  await writeFile(devVarsPath,'LOCAL_LAUNCH_PROJECT_IDS="[]"\nLOCAL_LAUNCH_CATALOG='+JSON.stringify(JSON.stringify(catalog))+'\nLOCAL_LAUNCH_PRIVATE_KEY="preserve"\n');
  const docker={command:async()=>JSON.stringify([{Endpoints:{docker:{Host:before.context.endpoint}}}]),commandLocal:async args=>{assert.equal(args[0],'inspect');return JSON.stringify(infos());}};
  const plan=await prepareBraun({launcherPath,devVarsPath,storageRoot:root,ollamaPath},{docker});
  return {root,before,launcherPath,devVarsPath,plan};
}

test('preparation performs no writes; local apply changes only Braun and keeps recoverable backups',async t=>{
  const f=await planFixture(t);assert.deepEqual(JSON.parse(await readFile(f.launcherPath,'utf8')),f.before);
  const result=await applyBraun(f.plan);assert.equal(result.appliedLocally,true);assert.equal(result.remoteChanges,false);
  const config=JSON.parse(await readFile(f.launcherPath,'utf8'));validateConfig(config);
  assert.deepEqual(config.projects[other],f.before.projects[other]);assert.equal(config.projects[BRAUN_ID].mode,'docker');
  assert.equal(config.projects[BRAUN_ID].containers.length,10);await verifyReadiness(config.projects[BRAUN_ID].targets.chat.readiness_program);
  assert.equal(parseVars(await readFile(f.devVarsPath,'utf8')).LOCAL_LAUNCH_PRIVATE_KEY,'preserve');
});

test('generated local catalog is valid under the actual Wrangler dotenv parser, including apostrophes',async t=>{
  const f=await planFixture(t);await applyBraun(f.plan);
  const entry={kind:'web',targets:['admin','chat'],note:Object.fromEntries(['zh','en','ja','fr'].map(lang=>[lang,"Owner's local demo\nwith quoted \"text\" and \\ paths"]))};
  await writeFile(f.devVarsPath,patchLocalCatalog(await readFile(f.devVarsPath,'utf8'),entry));
  const bindings=unstable_getVarsForDev(join(f.root,'wrangler.jsonc'),undefined,{},undefined,true);
  const env=Object.fromEntries(Object.entries(bindings).map(([key,binding])=>[key,binding.value]));
  assert.deepEqual(localCatalog(env)[BRAUN_ID],entry);assert.equal(localProjectEnabled(env,BRAUN_ID),true);
  assert.equal(env.LOCAL_LAUNCH_PRIVATE_KEY,'preserve');
});

test('concurrent configuration edits are rejected before writing anything',async t=>{
  const f=await planFixture(t);await writeFile(f.devVarsPath,'concurrent edit');
  await assert.rejects(applyBraun(f.plan),/changed during/);assert.deepEqual(JSON.parse(await readFile(f.launcherPath,'utf8')),f.before);
});

test('changed registered artifacts are rejected before any readiness program can execute',async t=>{
  const f=await planFixture(t);await applyBraun(f.plan);
  const config=JSON.parse(await readFile(f.launcherPath,'utf8')),program=config.projects[BRAUN_ID].targets.chat.readiness_program;
  await writeFile(join(f.root,'ollama.exe'),'changed executable');
  await assert.rejects(verifyReadiness(program),/artifact/);
});

test('signed launcher preserves model errors, partial-start records and never reports ready',async t=>{
  const f=await planFixture(t);await applyBraun(f.plan);
  const config=JSON.parse(await readFile(f.launcherPath,'utf8'));
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  config.public_key=await crypto.subtle.exportKey('jwk',keys.publicKey);
  const privateKey=await crypto.subtle.exportKey('jwk',keys.privateKey),states=[];
  const ticket=await issueLocalTicket(privateKey,BRAUN_ID,'zh',config.issuer,undefined,'chat');
  const result=await launchLocal('yaqi-local://launch?ticket='+ticket,config,{
    openBrowser:async()=>{},statusServer:async()=>({url:'http://127.0.0.1:9000/status/',set:(...args)=>states.push(args),close:async()=>{}}),
    docker:{launch:async(_project,_update,record)=>{record('native:77');throw new Error('model_missing');}},
  });
  assert.equal(result.state,'failed');assert.equal(result.error,'model_missing');assert.deepEqual(result.started,['native:77']);
  assert.equal(states.some(state=>state[0]==='ready'),false);
  assert.equal(states.at(-1)[1],'model_missing');assert.equal(states.at(-1)[3],true);
});

test('every readiness failure has user-facing copy in all four languages',()=>{
  for(const lang of ['zh','en','ja','fr'])for(const code of readinessErrors)assert.ok(localCopy[lang][code]?.length>8);
});
