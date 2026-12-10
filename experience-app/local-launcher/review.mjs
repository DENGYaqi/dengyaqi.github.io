import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {validateConfig} from './config.mjs';
import {exportCatalog} from './catalog.mjs';
import {localLaunchPanel} from '../src/local-launch.js';
import client from '../src/local-launch-client.js';
import {issueLocalTicket,verifyLocalTicket} from '../src/local-ticket.js';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const read=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
export async function reviewServer({configPath,keyPath,checklistPath,port=18880}){
  const key=await read(keyPath),csrf=randomBytes(24).toString('hex');
  let origin;
  const configuration=async()=>validateConfig(await read(configPath));
  const initial=await configuration(),id=Object.keys(initial.projects)[0];
  await verifyLocalTicket(await issueLocalTicket(key,id,'zh',initial.issuer),initial.public_key,initial.issuer);
  const app=http.createServer(async(request,response)=>{
    const send=(body,status=200,type='text/html; charset=utf-8')=>{response.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});response.end(body);};
    try{
      if(request.headers.host!==new URL(origin).host)return send('Forbidden',403);
      const url=new URL(request.url,origin),config=await configuration();
      const env={...exportCatalog(config),LOCAL_LAUNCH_ENABLED:'true'};
      if(request.method==='GET'&&url.pathname==='/'){
        const checklist=checklistPath?await read(checklistPath):{};
        const cards=Object.entries(config.projects).map(([id,p])=>{
          const item=checklist[id]||{},steps=item.steps||[],limits=item.limits||p.reason?.zh||p.display?.note?.zh||'';
          return `<details data-project="${id}"><summary>${escape(p.title)} <small>${escape(item.status||({unavailable:'不提供启动',group:'多个入口',sample:'本地实验',android:'Android',native:'本机程序',docker:'本地网页'}[p.mode]||p.mode))}</small></summary><p>${escape(limits)}</p>${steps.length?`<ol>${steps.map(s=>`<li>${escape(s)}</li>`).join('')}</ol>`:''}${id==='add54c1a-76ba-4e61-abf6-f73fc362f824'?'<p><a class="button" href="/mini-setup/">首次配置说明：商城与预约小程序</a></p>':''}<div data-panel></div></details>`;
        }).join('');
        return send(`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>本机项目测试</title><style>body{font:16px/1.7 system-ui;margin:32px auto;padding:0 20px;max-width:1050px;color:#20252c;background:#f5f6f8}h1{margin-bottom:8px}details{background:white;border:1px solid #d9dde4;border-radius:10px;margin:14px 0;padding:18px}summary{cursor:pointer;font-weight:650}small{float:right;color:#596473}.actions{display:flex;gap:12px;flex-wrap:wrap}.button,button{display:inline-block;background:#b75800;color:white;border:0;border-radius:6px;padding:10px 16px;text-decoration:none;font:inherit;cursor:pointer}[aria-disabled=true]{opacity:.45;cursor:wait}[hidden]{display:none!important}.muted{color:#596473}li{margin:6px 0}</style><h1>本机项目测试</h1><p>逐个展开项目并点击启动。首次使用时，请确认浏览器打开本机启动器的提示。已运行的服务会复用。</p><p>本页用于本机验收；正式网站尚未发布的入口也在此列出。完成一次操作后再测试下一个项目。</p>${cards}<script src="/local-launch.js" defer></script><script src="/review.js" defer></script></html>`);
      }
      if(request.method==='GET'&&url.pathname==='/local-launch.js')return send(client,200,'text/javascript; charset=utf-8');
      if(request.method==='GET'&&url.pathname==='/review.js')return send(`for(const node of document.querySelectorAll('details[data-project]'))node.addEventListener('toggle',async()=>{const panel=node.querySelector('[data-panel]');if(!node.open){document.dispatchEvent(new CustomEvent('project-detail-closed',{detail:{root:panel}}));panel.innerHTML='';return;}try{const r=await fetch('/panel?id='+encodeURIComponent(node.dataset.project));if(!r.ok)throw Error();const text=await r.text();if(!node.open)return;panel.innerHTML=text;document.dispatchEvent(new CustomEvent('project-detail-loaded',{detail:{root:panel}}));}catch{panel.textContent='无法读取本机启动入口，请刷新页面。';}});`,200,'text/javascript; charset=utf-8');
      if(request.method==='GET'&&url.pathname==='/panel'){
        const id=url.searchParams.get('id');if(!config.projects[id])return send('Not found',404);
        return send(localLaunchPanel(id,{role:'admin',csrf_token:csrf},'zh',env).replaceAll('href="/files/',`href="${escape(config.issuer)}/files/`));
      }
      if(request.method==='GET'&&url.pathname==='/zh/local-launch/setup/')return send('<h1>首次配置</h1><p>本机启动器需登记在当前 Windows 用户下。请使用交付目录中的安装脚本完成登记，然后返回测试页。</p><p><a href="/">返回本机项目测试</a></p>');
      if(request.method==='GET'&&url.pathname==='/mini-setup/')return send('<h1>乐法购小程序首次配置</h1><p>当前按本人决定保留服务端口关闭状态，尚未启用一键打开。</p><ol><li>打开本机已安装的微信开发者工具，使用本人微信扫码登录。</li><li>确认账号具有对应小程序的开发权限。</li><li>需要启用一键打开时，在开发者工具“设置 → 安全设置”中开启服务端口。</li><li>商城源码：D:\\项目\\乐法购\\乐法购；预约源码：D:\\项目\\乐法购\\乐法购预约。</li><li>启动配置已保存在交付目录的 mini-ready.private.json。告知我启用后，可核验并接回测试页，无需上传或发布小程序。</li></ol><p>云开发登录、云环境与业务数据需分别验证；当前未把离线启动等同于云业务通过。</p><p><a href="/">返回本机项目测试</a></p>');
      const match=url.pathname.match(/^\/api\/projects\/([0-9a-f-]+)\/local-launch$/);
      if(match&&request.method==='POST'){
        if(request.headers.origin!==origin)return send('Forbidden',403);
        let body='';for await(const chunk of request){body+=chunk;if(body.length>2048)return send('Too large',413);}
        const form=new URLSearchParams(body),actual=Buffer.from(form.get('csrf')||''),expected=Buffer.from(csrf);
        if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return send('Forbidden',403);
        const p=config.projects[match[1]],target=form.get('target');
        if(!p||p.mode==='unavailable'||(p.targets?!Object.hasOwn(p.targets,target):target!==null))return send('Not configured',409);
        const ticket=await issueLocalTicket(key,match[1],'zh',config.issuer,undefined,target??undefined);
        return send(JSON.stringify({uri:'yaqi-local://launch?ticket='+ticket,expires_at:Math.floor(Date.now()/1000)+60}),200,'application/json');
      }
      return send('Not found',404);
    }catch{return send('本机测试页配置读取失败，请查看本机配置检查结果。',500);}
  });
  await new Promise(done=>app.listen(port,'127.0.0.1',done));origin=`http://127.0.0.1:${app.address().port}`;
  return {server:app,url:origin};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),value=name=>args[args.indexOf(name)+1];
  if(!args.includes('--config')||!args.includes('--key'))throw Error('Expected --config <path> --key <path> [--checklist <path>]');
  const result=await reviewServer({configPath:value('--config'),keyPath:value('--key'),checklistPath:args.includes('--checklist')?value('--checklist'):undefined});
  console.log(`本机项目测试：${result.url}`);
}
