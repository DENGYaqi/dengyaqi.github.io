import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {verifyFiles} from './native.mjs';
import {localUrl} from './config.mjs';
const input=process.argv[2];
try{
 const c=JSON.parse(await readFile(input,'utf8')),url=localUrl(c.url);
 if(new URL(url).pathname!=='/'||typeof c.model!=='string'||!/^[0-9a-f]{64}$/.test(c.digest))throw Error('config');
 await verifyFiles([{path:c.executable,sha256:c.sha256}]);
 let response;
 try{response=await fetch(url+'api/tags',{signal:AbortSignal.timeout(3000)});}catch(e){
  if(e.cause?.code!=='ECONNREFUSED')throw Error('model_unavailable');
  const child=spawn(c.executable,['serve'],{shell:false,windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,OLLAMA_HOST:new URL(url).host}});
  await new Promise((done,fail)=>{child.once('spawn',done);child.once('error',fail);});console.log(JSON.stringify({started_pid:child.pid}));child.unref();
  for(let i=0;i<20;i++){try{response=await fetch(url+'api/tags',{signal:AbortSignal.timeout(1000)});break;}catch{await new Promise(done=>setTimeout(done,500));}}
 }
 if(!response?.ok)throw Error('model_unavailable');
 const tags=await response.json(),model=tags.models?.find(m=>m.name===c.model||m.model===c.model);
 if(!model)throw Error('model_missing');if(model.digest.replace(/^sha256:/,'')!==c.digest)throw Error('model_mismatch');
 const ready=await fetch(url+'api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:c.model,prompt:'',stream:false,keep_alive:'5m'}),signal:AbortSignal.timeout(120000)});
 if(!ready.ok||(await ready.json()).done!==true)throw Error('model_unavailable');
 console.log(JSON.stringify({ok:true}));
}catch(e){console.log(JSON.stringify({ok:false,error:['config','artifact','model_missing','model_mismatch'].includes(e.message)?e.message:'model_unavailable'}));process.exitCode=1;}
