import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {reviewServer} from '../local-launcher/review.mjs';
import {verifyLocalTicket,parseLocalUri} from '../src/local-ticket.js';

test('local review uses the actual panel and signs only configured projects with same-origin CSRF',async t=>{
 const path=await mkdtemp(join(tmpdir(),'local-review-'));assert.ok(resolve(path).startsWith(resolve(tmpdir())+sep));t.after(()=>rm(path,{recursive:true,force:true}));
 const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),publicKey=await crypto.subtle.exportKey('jwk',keys.publicKey),key=await crypto.subtle.exportKey('jwk',keys.privateKey);
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',issuer='https://portal.example.com';
 const note={zh:'本机应用',en:'Local app',ja:'本機アプリ',fr:'Application locale'};
 const config={version:1,issuer,public_key:publicKey,docker_path:process.execPath,state_path:join(path,'state.sqlite'),context:{name:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'},projects:{[id]:{title:'<script>not markup</script>',mode:'open',timeout_seconds:5,open_url:'http://127.0.0.1:18881/',health_urls:['http://127.0.0.1:18881/'],display:{kind:'web',note}}}};
 await writeFile(join(path,'config.json'),JSON.stringify(config));await writeFile(join(path,'key.json'),JSON.stringify(key));
 const {server,url}=await reviewServer({configPath:join(path,'config.json'),keyPath:join(path,'key.json'),port:0});t.after(()=>new Promise(done=>server.close(done)));
 const page=await fetch(url);assert.equal(page.headers.get('x-frame-options'),'DENY');assert.match(await page.text(),/&lt;script&gt;not markup/);
 const panel=await (await fetch(url+'/panel?id='+id)).text(),csrf=panel.match(/name="csrf" value="([a-f0-9]+)"/)[1];
 const body=new URLSearchParams({csrf,lang:'zh'}),endpoint=url+'/api/projects/'+id+'/local-launch';
 assert.equal((await fetch(endpoint,{method:'POST',headers:{Origin:'https://foreign.example.com'},body})).status,403);
 assert.equal((await fetch(endpoint,{method:'POST',headers:{Origin:url},body:new URLSearchParams({csrf:'wrong'})})).status,403);
 const response=await fetch(endpoint,{method:'POST',headers:{Origin:url},body});assert.equal(response.status,200);
 const result=await response.json(),claims=await verifyLocalTicket(parseLocalUri(result.uri),publicKey,issuer);assert.equal(claims.sub,id);
 assert.equal((await fetch(url+'/api/projects/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/local-launch',{method:'POST',headers:{Origin:url},body})).status,409);
 assert.equal((await fetch(url+'/key.json')).status,404);
 const setup=await (await fetch(url+'/mini-setup/')).text();assert.match(setup,/服务端口关闭/);assert.match(setup,/乐法购预约/);
});
