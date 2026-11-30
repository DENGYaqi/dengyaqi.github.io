import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import http from 'node:http';
import { projectId, runtimeFixture } from './runtime-fixture.mjs';
import { now } from '../src/runtime-shared.js';
import { issueLocalTicket, verifyLocalTicket, parseLocalUri } from '../src/local-ticket.js';
import localClient from '../src/local-launch-client.js';
import { localCopy } from '../src/local-launch-copy.js';
import { LocalDocker } from '../local-launcher/docker.mjs';
import { LocalState } from '../local-launcher/state.mjs';
import { fingerprint, validateConfig, localUrl } from '../local-launcher/config.mjs';
import { statusServer } from '../local-launcher/status.mjs';
import { launchLocal } from '../local-launcher/index.mjs';
import { NativeRuntime } from '../local-launcher/native.mjs';

const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign','verify']);
const privateKey = await crypto.subtle.exportKey('jwk', keys.privateKey), publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey);
const issuer = 'https://portal.example.com', path = `/api/projects/${projectId}/local-launch`;
const context = { name: 'desktop-linux', endpoint: 'npipe:////./pipe/dockerDesktopLinuxEngine' };
const uri = async (id = projectId, lang = 'zh') => `yaqi-local://launch?ticket=${await issueLocalTicket(privateKey, id, lang, issuer)}`;
async function fixture() {
  const f = await runtimeFixture();
  Object.assign(f.env, { LAUNCH_ENABLED: 'false', LOCAL_LAUNCH_ENABLED: 'true', LOCAL_LAUNCH_PRIVATE_KEY: JSON.stringify(privateKey), LOCAL_LAUNCH_ISSUER: issuer, LOCAL_LAUNCH_PROJECT_IDS: JSON.stringify([projectId]) });
  return f;
}
async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'yaqi-local-test-'));
  t.after(async () => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}
function config(directory, projects = {}) { return { version: 1, issuer, public_key: publicKey, docker_path: resolve('docker.exe'), state_path: join(directory,'state.sqlite'), context, projects }; }
const project = { title: 'Demo', mode: 'open', open_url: 'http://127.0.0.1:8765/', health_urls: ['http://127.0.0.1:8765/'], timeout_seconds: 5 };

test('signed native launches share replay protection and return text without a browser redirect', async t => {
  const directory = await temporary(t);
  const p = {title:'Sample',mode:'sample',timeout_seconds:5,programs:[{executable:process.execPath,cwd:directory,sha256:'a'.repeat(64),args:[],files:[]}],reason:{zh:'离线样例'}};
  let calls = 0;
  const dependencies = {openBrowser:async()=>{},native:{launch:async(_p,id,_store,update)=>{calls++;assert.equal(id,projectId);update('starting');return {output:'PASS sample'};}},docker:{launch:()=>{throw new Error('Wrong runtime');}}};
  const ticketUri = await uri(), cfg = config(directory,{[projectId]:p});
  const first = await launchLocal(ticketUri,cfg,dependencies);
  try {
    assert.equal(first.state,'ready');assert.equal(first.url,undefined);
    const state = await (await fetch(new URL('state',first.status.url))).json();
    assert.equal(state.output,'PASS sample');assert.match(state.message,/离线样例/);
  } finally { first.status.close(); }
  const replay = await launchLocal(ticketUri,cfg,dependencies);
  try { assert.equal(replay.error,'ticket');assert.equal(calls,1); } finally { replay.status.close(); }
});

test('partial native and mixed starts are journaled and explained in all four languages', async t => {
  for (const lang of ['zh','en','ja','fr']) for (const withContainer of [false,true]) {
    const directory = await temporary(t), containerId = 'b'.repeat(64);
    const program = {executable:process.execPath,cwd:directory,sha256:'a'.repeat(64),args:[],files:[]};
    const p = {title:'Native demo',mode:'native',timeout_seconds:5,programs:[program,program],...(withContainer ? {containers:[{id:containerId,fingerprint:'c'.repeat(64)}]} : {})};
    const cfg = config(directory,{[projectId]:p});let spawned=0;
    const native = new NativeRuntime(cfg, {verify:async()=>{},sleep:async()=>{},spawn:async()=>{if(++spawned===2)throw new Error('process');return 101;},inspect:async pid=>({pid,started_at:'first',executable:program.executable}),docker:{startContainers:async(_p,_update,record)=>record(containerId)}});
    const result = await launchLocal(await uri(projectId,lang),cfg,{openBrowser:async()=>{},native});
    try {
      const expected = [...(withContainer ? [containerId] : []),'native:101'];
      assert.equal(result.state,'failed');assert.equal(result.error,'process');assert.deepEqual(result.started,expected);
      const state = await (await fetch(new URL('state',result.status.url))).json();
      assert.equal(state.message,`${localCopy[lang].process} ${localCopy[lang].partial}`);
      assert.doesNotMatch(state.message,/Docker Desktop|native:101|node\.exe/);
      const journal = new LocalState(cfg.state_path);
      try { const row=journal.db.prepare('SELECT state,started_ids FROM operations').get();assert.equal(row.state,'failed');assert.deepEqual(JSON.parse(row.started_ids),expected); }
      finally { journal.close(); }
    } finally { await result.status.close(); }
  }
});

test('native creation is reported even when later identity confirmation fails', async t => {
  const directory = await temporary(t), program={executable:process.execPath,cwd:directory,sha256:'a'.repeat(64),args:[],files:[]};
  const cfg=config(directory,{[projectId]:{title:'Demo',mode:'native',timeout_seconds:5,programs:[program]}});
  const native=new NativeRuntime(cfg,{verify:async()=>{},sleep:async()=>{},spawn:async()=>102,inspect:async()=>{throw new Error('private diagnostic');}});
  const result=await launchLocal(await uri(),cfg,{openBrowser:async()=>{},native});
  try {
    assert.equal(result.error,'process');assert.deepEqual(result.started,['native:102']);
    const state=await (await fetch(new URL('state',result.status.url))).json();
    assert.equal(state.message,`${localCopy.zh.process} ${localCopy.zh.partial}`);assert.doesNotMatch(state.message,/private diagnostic/);
  } finally { await result.status.close(); }
});

test('Android reports a newly started emulator if device verification fails', async t => {
  const directory = await temporary(t);
  const hash = 'a'.repeat(64);
  const android = {
    adb:process.execPath,adb_sha256:hash,apk:join(directory,'app.apk'),apk_sha256:hash,
    serial:'emulator-5554',avd:'Demo',package:'com.demo.app',activity:'com.demo.app/.Main',version_code:'1',
    emulator:{executable:process.execPath,cwd:directory,sha256:hash,args:['-avd','Demo','-port','5554','-no-snapshot-save'],files:[]},
  };
  const cfg = config(directory,{[projectId]:{title:'Android demo',mode:'android',timeout_seconds:5,android}});
  for (const alreadyRunning of [false,true]) {
    let spawns = 0;
    const native = new NativeRuntime(cfg,{
      verify:async()=>{},
      spawn:async()=>{spawns++;return 106;},
      run:async(_file,args)=>{
        const command = args.slice(2).join(' ');
        if (command === 'get-state') return {stdout:alreadyRunning ? 'device' : 'offline'};
        if (command === 'shell getprop sys.boot_completed') return {stdout:'1'};
        assert.equal(command,'emu avd name');
        return {stdout:'WrongAVD'};
      },
    });
    const result = await launchLocal(await uri(),cfg,{openBrowser:async()=>{},native});
    try {
      const started = alreadyRunning ? [] : ['native:106'];
      assert.equal(spawns,started.length);
      assert.equal(result.state,'failed');
      assert.equal(result.error,'device');
      assert.deepEqual(result.started,started);
      const state = await (await fetch(new URL('state',result.status.url))).json();
      assert.equal(state.message,alreadyRunning ? localCopy.zh.device : `${localCopy.zh.device} ${localCopy.zh.partial}`);
      const store = new LocalState(cfg.state_path);
      try {
        const row = store.db.prepare('SELECT started_ids FROM operations ORDER BY rowid DESC LIMIT 1').get();
        assert.deepEqual(JSON.parse(row.started_ids),started);
      } finally { store.close(); }
    } finally { await result.status.close(); }
  }
});

test('PID write failure shows partial startup even when all later database writes fail',async t=>{
  for(const readonly of [false,true]) {
    const directory=await temporary(t),program={executable:process.execPath,cwd:directory,sha256:'a'.repeat(64),args:[],files:[]};
    const cfg=config(directory,{[projectId]:{title:'Demo',mode:'native',timeout_seconds:5,programs:[program]}});let spawned=0;
    const native={launch:async(p,id,store,update,record)=>{
      if(!readonly)store.db.exec("CREATE TEMP TRIGGER reject_pid BEFORE INSERT ON native_instances WHEN NEW.pid > 0 BEGIN SELECT RAISE(FAIL,'private storage diagnostic'); END");
      const runtime=new NativeRuntime(cfg,{verify:async()=>{},sleep:async()=>{},spawn:async()=>{spawned++;if(readonly)store.db.exec('PRAGMA query_only=ON');return 105;}});
      return runtime.launch(p,id,store,update,record);
    }};
    const progress=async(...args)=>{const server=await statusServer(...args);t.after(()=>server.close());return server;};
    const result=await launchLocal(await uri(),cfg,{openBrowser:async()=>{},native,statusServer:progress});
    try {
      assert.equal(result.state,'failed');assert.equal(result.error,'unknown');assert.deepEqual(result.started,['native:105']);assert.equal(result.url,undefined);
      const state=await (await fetch(new URL('state',result.status.url))).json();
      assert.equal(state.message,`${localCopy.zh.unknown} ${localCopy.zh.partial}`);assert.equal(state.url,undefined);
      assert.doesNotMatch(JSON.stringify(state),/private storage|SQLITE|native:105/);
      const store=new LocalState(cfg.state_path);
      try {
        assert.equal(store.instance(`${projectId}:0`).pid,0);
        const operation=store.db.prepare('SELECT state,started_ids FROM operations').get();
        if(!readonly){assert.equal(operation.state,'failed');assert.deepEqual(JSON.parse(operation.started_ids),['native:105']);}
        const runtime=new NativeRuntime(cfg,{verify:async()=>{},spawn:async()=>{spawned++;return 106;}});
        await assert.rejects(runtime.ensureProgram(program,`${projectId}:0`,store,false),/busy/);
        assert.equal(spawned,1);
      } finally {store.close();}
    } finally {await result.status.close();}
  }
});

test('database write failure before process creation does not show partial startup',async t=>{
  const directory=await temporary(t),program={executable:process.execPath,cwd:directory,sha256:'a'.repeat(64),args:[],files:[]};
  const cfg=config(directory,{[projectId]:{title:'Demo',mode:'native',timeout_seconds:5,programs:[program]}});let spawned=0;
  const native={launch:async(p,id,store,update,record)=>{
    store.db.exec('PRAGMA query_only=ON');
    return new NativeRuntime(cfg,{verify:async()=>{},spawn:async()=>{spawned++;return 105;}}).launch(p,id,store,update,record);
  }};
  const progress=async(...args)=>{const server=await statusServer(...args);t.after(()=>server.close());return server;};
  const result=await launchLocal(await uri(),cfg,{openBrowser:async()=>{},native,statusServer:progress});
  try {
    assert.equal(result.state,'failed');assert.deepEqual(result.started,[]);assert.equal(spawned,0);
    assert.equal((await (await fetch(new URL('state',result.status.url))).json()).message,localCopy.zh.unknown);
  } finally {await result.status.close();}
});

test('HTTP success after the native process exits cannot publish ready or a redirect URL',async t=>{
  const directory=await temporary(t),program={executable:process.execPath,cwd:directory,sha256:'a'.repeat(64),args:[],files:[]};
  const cfg=config(directory,{[projectId]:{...project,mode:'native',programs:[program]}});let alive=true,probes=0;
  const docker=new LocalDocker(cfg,{fetch:async()=>{probes++;alive=false;return new Response('another service',{status:200});}});
  const native=new NativeRuntime(cfg,{docker,verify:async()=>{},sleep:async()=>{},spawn:async()=>104,inspect:async pid=>alive?{pid,started_at:'original',executable:program.executable}:null});
  const result=await launchLocal(await uri(),cfg,{openBrowser:async()=>{},native});
  try {
    assert.equal(probes,1);assert.equal(result.state,'failed');assert.equal(result.error,'process');assert.equal(result.url,undefined);
    const state=await (await fetch(new URL('state',result.status.url))).json();
    assert.equal(state.stage,'failed');assert.equal(state.url,undefined);
    assert.equal(state.message,`${localCopy.zh.process} ${localCopy.zh.partial}`);
    const store=new LocalState(cfg.state_path);
    try {assert.equal(store.db.prepare('SELECT state FROM operations').get().state,'failed');}finally{store.close();}
  } finally {await result.status.close();}
});

test('preflight failures, rejected spawns and reused native processes do not claim new partial starts', async t => {
  for(const scenario of ['preflight','spawn','reuse']) {
    const directory=await temporary(t), program={executable:process.execPath,cwd:directory,sha256:'a'.repeat(64),args:[],files:[]};
    const cfg=config(directory,{[projectId]:{title:'Demo',mode:'native',timeout_seconds:5,programs:[program,program]}});
    const native=new NativeRuntime(cfg,{verify:async()=>{if(scenario==='preflight')throw new Error('artifact');},sleep:async()=>{},spawn:async()=>{throw new Error('process');},inspect:async pid=>({pid,started_at:'existing',executable:program.executable})});
    if(scenario==='reuse') {
      const store=new LocalState(cfg.state_path), spawn=native.spawn;
      try { native.spawn=async()=>103;await native.ensureProgram(program,`${projectId}:0`,store,false); }
      finally { native.spawn=spawn;store.close(); }
    }
    const result=await launchLocal(await uri(),cfg,{openBrowser:async()=>{},native});
    try {
      assert.equal(result.state,'failed');assert.deepEqual(result.started,[]);
      const state=await (await fetch(new URL('state',result.status.url))).json();
      assert.equal(state.message,localCopy.zh[scenario==='preflight'?'artifact':'process']);
    } finally { await result.status.close(); }
  }
});

test('catalog-blocked and document projects cannot issue local launch tickets', async () => {
  const f = await fixture(), note={zh:'说明',en:'Note',ja:'説明',fr:'Note'};
  for(const kind of ['unavailable','document']) {
    f.env.LOCAL_LAUNCH_CATALOG=JSON.stringify({[projectId]:{kind,note,file_id:projectId}});
    assert.equal((await f.post(path,{},'owner')).status,409);
  }
  f.env.LOCAL_LAUNCH_CATALOG='{invalid';
  assert.equal((await f.post(path,{},'owner')).status,409);
});

test('local launch is admin-only, POST-only, CSRF-protected and independent from remote launch', async () => {
  const f = await fixture();
  assert.equal((await f.call(path, {}, null)).status, 401);
  assert.equal((await f.post(path)).status, 403);
  assert.equal((await f.call(path, {}, 'owner')).status, 405);
  assert.equal((await f.post(path, { csrf: 'bad' }, 'owner')).status, 403);
  assert.equal((await f.call(path, { method: 'POST', headers: { Origin: 'https://evil.example.com' }, body: new URLSearchParams({ csrf: f.sessions.owner.csrf_token }) }, 'owner')).status, 403);
  const result = await f.post(path, { lang: 'fr' }, 'owner');
  assert.equal(result.status, 200); assert.equal(result.headers.get('Cache-Control'), 'private, no-store');
  const body = await result.json(), claims = await verifyLocalTicket(parseLocalUri(body.uri), publicKey, issuer);
  assert.equal(claims.sub, projectId); assert.equal(claims.lang, 'fr'); assert.equal(body.expires_at, claims.exp);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM runtime_runs').get().n, 0);
  assert.equal((await f.launch()).response.status, 503);
  for (const sql of ["UPDATE projects SET status='draft'", "UPDATE accounts SET enabled=0 WHERE id='owner'"]) {
    f.sqlite.exec(sql); assert.notEqual((await f.post(path, {}, 'owner')).status, 200);
  }
});

test('local tickets fail closed for disabled mode, missing key, wrong language and excessive requests', async () => {
  const f = await fixture();
  f.env.LOCAL_LAUNCH_ENABLED = 'false'; assert.equal((await f.post(path, {}, 'owner')).status, 503);
  f.env.LOCAL_LAUNCH_ENABLED = 'true'; assert.equal((await f.post(path, { lang: 'bad' }, 'owner')).status, 400);
  for (let i = 0; i < 10; i++) assert.equal((await f.post(path, {}, 'owner')).status, 200);
  assert.equal((await f.post(path, {}, 'owner')).status, 429);
  f.env.LOCAL_LAUNCH_PRIVATE_KEY = ''; assert.equal((await f.post(path, {}, 'owner')).status, 503);
});

test('four-language local controls do not leak addresses, keys or commands and remain hidden from visitors', async () => {
  const f = await fixture();
  for (const lang of ['zh','en','ja','fr']) {
    const html = await (await f.call(`/${lang}/projects/${projectId}/`, {}, 'owner')).text();
    assert.ok(html.includes(localCopy[lang].start)); assert.match(html, /data-local-launch=/);
    assert.match(html,new RegExp(`<div class="actions"><form[\\s\\S]*?</form><a class="button" data-local-retry hidden>[\\s\\S]*?</a><a class="button" data-local-setup href="/${lang}/local-launch/setup/">${localCopy[lang].setup}</a></div>`));
    assert.doesNotMatch(html, /127\.0\.0\.1|npipe:|PRIVATE_KEY|yaqi-local:\/\/|docker start/);
    assert.doesNotMatch(await (await f.call(`/${lang}/projects/${projectId}/`)).text(), /data-local-launch=/);
    assert.equal((await f.call(`/${lang}/local-launch/setup/`, {}, 'owner')).status, 200);
    assert.equal((await f.call(`/${lang}/local-launch/setup/`)).status, 403);
  }
});

test('signed tickets reject tampering, algorithm confusion, extra claims, wrong issuer and clock expiry', async () => {
  const ticket = await issueLocalTicket(privateKey, projectId, 'zh', issuer, 1000);
  assert.equal((await verifyLocalTicket(ticket, publicKey, issuer, 1030)).sub, projectId);
  for (const time of [990,1060,2000]) await assert.rejects(verifyLocalTicket(ticket, publicKey, issuer, time));
  await assert.rejects(verifyLocalTicket(ticket, publicKey, 'https://other.example.com', 1030));
  const [header, payload, signature] = ticket.split('.');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  await assert.rejects(verifyLocalTicket(`${header}.${encode({ sub: crypto.randomUUID() })}.${signature}`, publicKey, issuer, 1030));
  await assert.rejects(verifyLocalTicket(`${encode({ alg: 'none', typ: 'JWT' })}.${payload}.${signature}`, publicKey, issuer, 1030));
  const data = `${header}.${encode({ ...JSON.parse(Buffer.from(payload,'base64url')), command: 'docker rm' })}`;
  const signed = Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, new TextEncoder().encode(data))).toString('base64url');
  await assert.rejects(verifyLocalTicket(`${data}.${signed}`, publicKey, issuer, 1030));
  for (const bad of ['yaqi-local://launch?ticket=x&command=start', 'yaqi-local://launch?ticket=x&ticket=y', 'yaqi-local://launch/path?ticket=x', 'https://launch?ticket=x', 'yaqi-local://launch?ticket=x#fragment', 'yaqi-local://launch?ticket=x";calc', 'yaqi-local://user@launch?ticket=x']) assert.throws(() => parseLocalUri(bad));
});

test('local URI accepts the Windows root slash without accepting other paths or changing signed claims', async () => {
  const original = await uri(), normalized = original.replace('launch?', 'launch/?');
  assert.equal(parseLocalUri(normalized), parseLocalUri(original));
  assert.equal((await verifyLocalTicket(parseLocalUri(normalized), publicKey, issuer)).sub, projectId);
  for (const path of ['//', '/path', '/./', '/%2e/', '/path/..']) {
    assert.throws(() => parseLocalUri(original.replace('launch?', `launch${path}?`)), /ticket/);
  }
  for (const suffix of ['&ticket=other', '&command=start', '#fragment', '\n', '\r\n', ' ']) assert.throws(() => parseLocalUri(normalized + suffix), /ticket/);
});

test('local state serializes starts across processes and rejects replay without stopping services', async t => {
  let first, second;
  t.after(() => { first?.close(); second?.close(); });
  const directory = await temporary(t);
  first = new LocalState(join(directory,'state.sqlite')); second = new LocalState(join(directory,'state.sqlite'));
  const ticket = { jti: crypto.randomUUID(), sub: projectId, exp: now() + 60 };
  const operation = first.begin(ticket);
  assert.throws(() => second.begin(ticket), /ticket/);
  assert.throws(() => second.begin({ ...ticket, jti: crypto.randomUUID() }), /busy/);
  const another = second.begin({ ...ticket, sub: crypto.randomUUID(), jti: crypto.randomUUID() });
  assert.throws(() => first.begin({ ...ticket, sub: crypto.randomUUID(), jti: crypto.randomUUID() }), /busy/);
  first.update(operation, ['kept'], 'ready'); second.update(another, [], 'failed');
  assert.throws(() => second.begin(ticket), /ticket/);
  const stale = first.begin({ ...ticket, jti: crypto.randomUUID() });
  first.db.prepare('UPDATE operations SET updated_at=? WHERE id=?').run(now()-601,stale);
  second.begin({ ...ticket, jti: crypto.randomUUID() });
  assert.equal(first.db.prepare('SELECT error FROM operations WHERE id=?').get(stale).error, 'interrupted');
});

test('private configuration pins loopback endpoints and a local Docker context', () => {
  assert.ok(validateConfig(config(tmpdir(), { [projectId]: project })));
  for (const url of ['http://example.com:8000/','http://127.0.0.1.evil:8000/','https://127.0.0.1:8000/','http://user:pass@localhost:8000/','file:///tmp/example','http://192.168.1.3:8000/']) assert.throws(() => localUrl(url));
  assert.throws(() => validateConfig({ ...config(tmpdir()), context: { name: 'remote', endpoint: 'tcp://example.com:2375' } }));
  assert.throws(() => validateConfig({ ...config(tmpdir()), public_key: privateKey }));
});

function dockerFixture(running = false) {
  const infos = ['a','b'].map(char => ({ Id: char.repeat(64), Name: '/service-' + char, Image: 'sha256:example', Config: { Labels: {}, Healthcheck: { Test: ['CMD','check'] } }, HostConfig: { PortBindings: {} }, Mounts: [], State: { Running: running, Health: { Status: 'healthy' } } }));
  const calls = [], started = [], profile = { ...project, mode: 'docker', containers: infos.map(info => ({ id: info.Id, fingerprint: fingerprint(info) })) };
  const command = async args => {
    calls.push(args);
    if (args[0] === 'context') return JSON.stringify([{ Endpoints: { docker: { Host: context.endpoint } } }]);
    const action = args[2];
    if (action === 'info') return '28';
    if (action === 'inspect') return JSON.stringify([infos.find(info => info.Id === args.at(-1))]);
    if (action === 'start') { infos.find(info => info.Id === args[3]).State.Running = true; return args[3]; }
    throw new Error('Unexpected command');
  };
  const docker = new LocalDocker({ context }, { command, fetch: async () => new Response('ready'), sleep: async () => {} });
  return { infos, calls, started, profile, docker };
}

test('container fingerprints ignore inspect ordering but detect changed mounts and ports', () => {
  const info = { Id: 'a'.repeat(64), Mounts: [{ Type: 'bind', Source: '/first', Destination: '/a', RW: false }, { Type: 'volume', Source: '/second', Destination: '/b', RW: true }], HostConfig: { PortBindings: { '80/tcp': [{ HostIp: '127.0.0.1', HostPort: '8080' }], '81/tcp': [{ HostIp: '127.0.0.1', HostPort: '8081' }] } } };
  const changed = structuredClone(info); changed.Mounts.reverse(); changed.HostConfig.PortBindings = Object.fromEntries(Object.entries(changed.HostConfig.PortBindings).reverse());
  assert.equal(fingerprint(info),fingerprint(changed));
  changed.Mounts[0].RW = !changed.Mounts[0].RW;
  assert.notEqual(fingerprint(info),fingerprint(changed));
});

test('local Docker starts dependencies in order and reuses already running containers', async () => {
  for (const running of [false,true]) {
    const f = dockerFixture(running);
    assert.equal(await f.docker.launch(f.profile, () => {}, id => f.started.push(id)), project.open_url);
    assert.deepEqual(f.started, running ? [] : f.infos.map(info => info.Id));
    assert.ok(f.calls.every(args => !args.some(arg => ['stop','rm','pull','build','compose','exec'].includes(arg))));
    assert.ok(f.calls.filter(args => args[2] === 'inspect').length >= 4);
  }
});

test('local Docker rejects all work before startup when identity or context changes', async () => {
  const f = dockerFixture(); f.infos[1].HostConfig.PortBindings = { '80/tcp': [{ HostPort: '9999' }] };
  await assert.rejects(f.docker.launch(f.profile, () => {}, () => {}), /container/);
  assert.equal(f.calls.some(args => args[2] === 'start'), false);
  const wrong = dockerFixture(); wrong.docker.command = async () => JSON.stringify([{ Endpoints: { docker: { Host: 'tcp://remote:2375' } } }]);
  await assert.rejects(wrong.docker.launch(wrong.profile, () => {}, () => {}), /context/);
});

test('local Docker starts Desktop only when needed and reports partial failures without rollback', async () => {
  const f = dockerFixture(), command = f.docker.command; let offline = true, desktop = 0;
  f.docker.command = async args => {
    if (args[0] === 'desktop') { desktop++; offline = false; return ''; }
    if (args[2] === 'info' && offline) throw new Error('offline');
    return command(args);
  };
  f.infos[1].State.Health.Status = 'unhealthy';
  await assert.rejects(f.docker.launch(f.profile, () => {}, id => f.started.push(id)), /health/);
  assert.equal(desktop, 1); assert.equal(f.started.length, 2);
  assert.ok(f.infos.every(info => info.State.Running));
});

test('health probes follow local login redirects but never reach other hosts', async () => {
  const f = dockerFixture(), reached = [];
  f.docker.fetch = async url => { reached.push(url); return url.endsWith('/login') ? new Response('login') : new Response(null, { status: 302, headers: { Location: '/login' } }); };
  assert.equal(await f.docker.health(project.open_url), true); assert.equal(reached.length, 2);
  f.docker.fetch = async () => new Response(null, { status: 302, headers: { Location: 'https://example.com' } });
  assert.equal(await f.docker.health(project.open_url), false);
});

test('local status has an unguessable read-only URL, no cross-site access and escaped content', async t => {
  const server = await statusServer('zh','<script>unsafe</script>'); t.after(() => server.close());
  const response = await fetch(server.url), html = await response.text();
  assert.equal(response.headers.get('Cache-Control'), 'no-store'); assert.ok(html.includes('&lt;script&gt;'));
  assert.equal((await fetch(server.url, { method: 'POST' })).status, 403);
  assert.equal((await fetch(server.url, { headers: { Origin: 'https://evil.example.com' } })).status, 403);
  const forgedHost = await new Promise((resolve, reject) => http.get(server.url, { headers: { Host: 'evil.example.com' } }, response => { response.resume(); resolve(response.statusCode); }).on('error', reject));
  assert.equal(forgedHost, 403);
  assert.equal((await fetch(new URL('/status/guess/state',server.url))).status, 404);
  server.set('failed','blocked','','', 'No hardware connected.');
  assert.match((await (await fetch(new URL('state',server.url))).json()).message, /No hardware/);
});

test('full helper flow verifies ticket, opens progress, records success, and rejects replays or excluded projects', async t => {
  const directory = await temporary(t), settings = config(directory, { [projectId]: project }), opened = [];
  const dependencies = { openBrowser: async url => opened.push(url), docker: { launch: async () => project.open_url } };
  const ticket = (await uri()).replace('launch?', 'launch/?');
  const result = await launchLocal(ticket, settings, dependencies); t.after(() => result.status.close());
  assert.equal(result.state, 'ready'); assert.equal(opened.length, 1);
  assert.equal((await (await fetch(new URL('state',result.status.url))).json()).url, project.open_url);
  const replay = await launchLocal(ticket, settings, dependencies); t.after(() => replay.status.close()); assert.equal(replay.error,'ticket');
  settings.projects[projectId] = { title: 'Excluded', mode: 'unavailable', reason: { zh: '保留项目' } };
  const blocked = await launchLocal(await uri(), settings, dependencies); t.after(() => blocked.status.close()); assert.equal(blocked.error,'blocked');
  assert.match((await (await fetch(new URL('state',blocked.status.url))).json()).message, /保留项目/);
  await assert.rejects(launchLocal('yaqi-local://launch?ticket=forged', settings, dependencies), /ticket/);
});

test('browser flow requires a real user click, prevents duplicate submits and clears expired credentials', async () => {
  let submit, expire, clicks = 0, resolveFetch;
  const button = {}, status = {}, help = {}, retry = { hidden: true, removeAttribute() { delete this.href; }, click() { clicks++; } };
  const form = { querySelector: () => button, addEventListener: (_, fn) => { submit = fn; } };
  const panel = { dataset: { localLaunch: path, working: 'working', sent: 'sent', error: 'error', expired: 'expired' }, querySelector: key => ({ form, '[role=status]': status, '[data-local-retry]': retry, '[data-local-help]': help })[key] };
  runInNewContext(localClient, { document: { querySelectorAll: selector => selector === '[data-local-launch]' ? [panel] : [], addEventListener() {} }, fetch: () => new Promise(resolve => { resolveFetch = resolve; }), FormData: class {}, URLSearchParams: class {}, Date, clearTimeout() {}, setTimeout(fn) { expire = fn; } });
  const first = submit({ preventDefault() {} }); await submit({ preventDefault() {} }); assert.equal(button.disabled,true);
  resolveFetch(Response.json({ uri: await uri(), expires_at: now()+60 })); await first;
  assert.equal(clicks,0); assert.equal(button.disabled,false); assert.equal(button.hidden,true); assert.equal(retry.hidden,false); assert.equal(status.textContent,'sent');
  await submit({ preventDefault() {} }); assert.equal(clicks,0);
  expire(); assert.equal(retry.href,undefined); assert.equal(retry.hidden,true); assert.equal(button.hidden,false); assert.equal(status.textContent,'expired');
  const next = submit({ preventDefault() {} }); resolveFetch(Response.json({ uri: 'javascript:alert(1)', expires_at: now()+60 })); await next;
  assert.equal(clicks,0); assert.equal(status.textContent,'error');
});

test('unregistered project buttons and signing are disabled in all four languages', async () => {
  const f = await fixture();
  for (const value of [undefined, '[]', 'broken', '{}', JSON.stringify(['bad',projectId])]) {
    f.env.LOCAL_LAUNCH_PROJECT_IDS = value;
    for (const lang of ['zh','en','ja','fr']) {
      const html = await (await f.call(`/${lang}/projects/${projectId}/`, {}, 'owner')).text();
      assert.ok(html.includes(localCopy[lang].not_configured)); assert.doesNotMatch(html, /data-local-launch=/);
    }
    assert.equal((await f.post(path, {}, 'owner')).status,409);
  }
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM login_attempts').get().n,0);
});

test('Windows protocol wrapper records safe diagnostics and builds hidden launch arguments without executing an app', { skip: process.platform !== 'win32' }, async t => {
  const directory = await temporary(t), configuration = join(directory,'private config.json');
  await writeFile(configuration,'{}');
  // Replace only the process creation command; never invoke the actual Node app or protocol.
  const script = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  function global:Start-Process {
    param($FilePath,$ArgumentList,$WindowStyle,$ErrorAction)
    if ($env:YAQI_TEST_FAIL -eq 'true') { throw 'sensitive-test-error' }
    @{ file=$FilePath; arguments=$ArgumentList; window=$WindowStyle } | ConvertTo-Json -Compress
  }
  & $env:YAQI_TEST_WRAPPER -ConfigPath $env:YAQI_TEST_CONFIG -NodePath $env:YAQI_TEST_NODE -Uri $env:YAQI_TEST_URI`;
  for (const [failure, localUri] of [[false,'yaqi-local://launch?ticket=a.b.c'],[false,'yaqi-local://launch/?ticket=a.b.c'],[true,'yaqi-local://launch/?ticket=a.b.c']]) {
    const result = spawnSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'), ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')], { encoding:'utf8', windowsHide:true, timeout:10000, env: { ...process.env, YAQI_TEST_FAIL:String(failure), YAQI_TEST_URI:localUri, YAQI_TEST_WRAPPER:fileURLToPath(new URL('../local-launcher/launch.ps1',import.meta.url)), YAQI_TEST_CONFIG:configuration, YAQI_TEST_NODE:process.execPath } });
    const raw = await readFile(join(directory,'last-protocol-activation.json'),'utf8'), diagnostic = JSON.parse(raw.replace(/^\uFEFF/,''));
    assert.equal(diagnostic.phase, failure ? 'node_start_failed' : 'node_started');
    assert.doesNotMatch(raw,/ticket|a\.b\.c|sensitive-test-error|private config/);
    if (!failure) {
      assert.equal(result.status,0); const invocation = JSON.parse(result.stdout);
      assert.equal(invocation.file,process.execPath); assert.equal(invocation.window,'Hidden');
      assert.ok(invocation.arguments.includes(`--config "${configuration}"`));
      assert.ok(invocation.arguments.endsWith(`"${localUri}"`));
    } else assert.notEqual(result.status,0);
  }
  for (const localUri of ['yaqi-local://launch/path?ticket=a.b.c', 'yaqi-local://launch/?ticket=a.b.c&command=start', 'yaqi-local://launch/?ticket=a.b.c\n']) {
    const result = spawnSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'), ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')], { encoding:'utf8', windowsHide:true, timeout:10000, env: { ...process.env, YAQI_TEST_FAIL:'false', YAQI_TEST_URI:localUri, YAQI_TEST_WRAPPER:fileURLToPath(new URL('../local-launcher/launch.ps1',import.meta.url)), YAQI_TEST_CONFIG:configuration, YAQI_TEST_NODE:process.execPath } });
    assert.notEqual(result.status,0);
    assert.equal(result.stdout.trim(),''); // Invalid URI must never reach the mocked process launcher.
  }
});

test('Windows registration refreshes and resolves new and updated commands without launching them', { skip: process.platform !== 'win32' }, () => {
  // Exercise the real Windows association API under a disposable protocol, never yaqi-local.
  const script = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  $ErrorActionPreference = 'Stop'
  . $env:YAQI_TEST_PROTOCOL
  $name = 'yaqi-local-test-' + [Guid]::NewGuid().ToString('N')
  $key = 'HKCU:\\Software\\Classes\\' + $name
  if (Test-Path -LiteralPath $key) { throw 'Test protocol already exists' }
  try {
    $command = '"' + $env:YAQI_TEST_NODE + '" --version "%1"'
    Register-LocalProtocol -Name $name -Command $command
    if ([YaqiLocalProtocolAssociation]::Command($name) -cne $command) { throw 'New registration not visible' }
    $command = '"' + $env:YAQI_TEST_NODE + '" --help "%1"'
    Register-LocalProtocol -Name $name -Command $command
    if ([YaqiLocalProtocolAssociation]::Command($name) -cne $command) { throw 'Updated registration not visible' }
    Remove-ItemProperty -LiteralPath $key -Name 'YaqiLocalLauncher'
    $refused = $false
    try { Register-LocalProtocol -Name $name -Command 'must-not-be-written' } catch { $refused = $true }
    if (-not $refused -or [YaqiLocalProtocolAssociation]::Command($name) -cne $command) { throw 'Foreign registration overwritten' }
    'registration-verified'
  } finally {
    if ($name -notmatch '^yaqi-local-test-[a-f0-9]{32}$') { throw 'Unsafe test cleanup' }
    Remove-Item -LiteralPath $key -Recurse -Force -ErrorAction SilentlyContinue
    [YaqiLocalProtocolAssociation]::Refresh()
  }`;
  const result = spawnSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'), ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')], { encoding:'utf8', windowsHide:true, timeout:20000, env: { ...process.env, YAQI_TEST_PROTOCOL:fileURLToPath(new URL('../local-launcher/protocol.ps1',import.meta.url)), YAQI_TEST_NODE:process.execPath } });
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/registration-verified/);
});

test('installer rejects an association visible only inside its process and checks the desktop user hive', { skip: process.platform !== 'win32' }, async () => {
  const script = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  $ErrorActionPreference = 'Stop'
  . $env:YAQI_TEST_PROTOCOL
  function global:Invoke-CimMethod {
    param($Namespace,$ClassName,$MethodName,$Arguments,$ErrorAction)
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if ($Namespace -ne 'root/default' -or $ClassName -ne 'StdRegProv' -or $MethodName -ne 'GetStringValue') { throw 'Wrong independent reader' }
    if ($Arguments.hDefKey -ne 2147483651 -or $Arguments.sSubKeyName -cne ($sid + '\\Software\\Classes\\yaqi-local\\shell\\open\\command') -or $Arguments.sValueName -cne '') { throw 'Wrong desktop user hive' }
    if ($global:reply -eq 'error') { throw 'Registry service unavailable' }
    return $global:reply
  }
  foreach ($reply in @(@{ReturnValue=2;sValue=$null},@{ReturnValue=5;sValue=$null},@{ReturnValue=0;sValue='other command'},'error')) {
    $global:reply = $reply
    $rejected = $false
    try { Assert-LocalProtocolVisible -Name 'yaqi-local' -Command 'expected command' } catch { $rejected = $true }
    if (-not $rejected) { throw 'Invisible registration accepted' }
  }
  $global:reply = @{ReturnValue=0;sValue='expected command'}
  Assert-LocalProtocolVisible -Name 'yaqi-local' -Command 'expected command'
  'independent-visibility-verified'`;
  const result = spawnSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'), ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')], { encoding:'utf8', windowsHide:true, timeout:10000, env: { ...process.env, YAQI_TEST_PROTOCOL:fileURLToPath(new URL('../local-launcher/protocol.ps1',import.meta.url)) } });
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/independent-visibility-verified/);
  const installer = await readFile(new URL('../local-launcher/install.ps1',import.meta.url),'utf8');
  const check = installer.indexOf('Assert-LocalProtocolVisible');
  assert.ok(check >= 0 && check < installer.indexOf("Write-Output 'Installed"));
});
