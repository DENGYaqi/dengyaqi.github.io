import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { validateConfig } from '../local-launcher/config.mjs';
import { exportCatalog } from '../local-launcher/catalog.mjs';
import { fileHash } from '../local-launcher/native.mjs';
import { launchLocal } from '../local-launcher/index.mjs';
import { issueLocalTicket } from '../src/local-ticket.js';
import { localCatalog,localLaunchPanel } from '../src/local-launch.js';
import { localCopy } from '../src/local-launch-copy.js';

const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',issuer='https://example.com';
const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const publicKey=await crypto.subtle.exportKey('jwk',keys.publicKey),privateKey=await crypto.subtle.exportKey('jwk',keys.privateKey);
const note={zh:'固定实验与界面',en:'Fixed experiment and interface',ja:'固定実験と画面',fr:'Expérience et interface'};
async function fixture(t){
  const directory=await mkdtemp(join(tmpdir(),'local-targets-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const sample={mode:'sample',timeout_seconds:5,programs:[{executable:process.execPath,sha256:await fileHash(process.execPath),cwd:directory,args:['-e',"console.log('REAL_SAMPLE_OK')"],files:[]}]};
  const project={title:'Two real runtimes',mode:'group',timeout_seconds:30,targets:{recognition:sample,api:{mode:'open',timeout_seconds:5,open_url:'http://127.0.0.1:18881/',health_urls:['http://127.0.0.1:18881/']}},display:{kind:'group',note}};
  return {project,config:{version:1,issuer,public_key:publicKey,docker_path:process.execPath,state_path:join(directory,'state.sqlite'),context:{name:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'},projects:{[id]:project}}};
}
test('group validation rejects unknown targets, nested dispatch and unsigned runtime overrides',async t=>{
  const {config}=await fixture(t);assert.equal(validateConfig(config),config);
  for(const mutate of [p=>p.targets.shell=p.targets.api,p=>p.targets.api.targets={admin:p.targets.recognition},p=>p.targets.api.open_url='https://example.com/',p=>p.programs=[]]){
    const changed=structuredClone(config);mutate(changed.projects[id]);assert.throws(()=>validateConfig(changed),/config/);
  }
});
test('group export contains only public notes and renders named links in all languages',async t=>{
  const {config}=await fixture(t),env={...exportCatalog(config),LOCAL_LAUNCH_ENABLED:'true'};
  assert.deepEqual(localCatalog(env)[id].targets,['recognition','api']);
  assert.doesNotMatch(JSON.stringify(env),/executable|state_path|REAL_SAMPLE_OK/);
  for(const lang of ['zh','en','ja','fr']){
    const html=localLaunchPanel(id,{role:'admin',csrf_token:'test'},lang,env);
    assert.ok(html.includes(localCopy[lang].targets.recognition));assert.ok(html.includes(localCopy[lang].targets.api));
  }
});
test('signed group selection runs the real fixed sample and real HTTP readiness separately',async t=>{
  const {project,config}=await fixture(t);
  const server=http.createServer((_q,r)=>r.end('REAL_API_OK'));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  project.targets.api.open_url=`http://127.0.0.1:${server.address().port}/`;project.targets.api.health_urls=[project.targets.api.open_url];
  for(const target of ['recognition','api']){
    const ticket=await issueLocalTicket(privateKey,id,'zh',issuer,undefined,target);
    const result=await launchLocal(`yaqi-local://launch?ticket=${ticket}`,config,{openBrowser:async()=>{}});
    try{assert.equal(result.state,'ready');if(target==='recognition')assert.equal(result.output.trim(),'REAL_SAMPLE_OK');else assert.equal(result.url,project.targets.api.open_url);}
    finally{result.status.close();}
  }
});
test('missing group target never starts a runtime',async t=>{
  const {config}=await fixture(t);let calls=0;
  const ticket=await issueLocalTicket(privateKey,id,'zh',issuer);
  const result=await launchLocal(`yaqi-local://launch?ticket=${ticket}`,config,{openBrowser:async()=>{},native:{launch:async()=>{calls++;}}});
  try{assert.equal(result.error,'ticket');assert.equal(calls,0);}finally{result.status.close();}
});
