'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net'),http=require('node:http'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{Server,utils}=require('ssh2'),{deviceKey,atomic,assertFree}=require('../core.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',()=>r(s.address().port))});
async function freePort(){const s=net.createServer(),p=await listen(s);await new Promise(r=>s.close(r));return p}
async function waitFile(f,child,timeout=45000){const end=Date.now()+timeout;while(Date.now()<end){if(fs.existsSync(f))return JSON.parse(fs.readFileSync(f));if(child.exitCode!==null)throw Error('application exited before result '+child.exitCode);await sleep(150)}throw Error('timeout '+path.basename(f))}
const fixtureModel='mock-model';
function responseSse(res,model){
 const msg={id:'msg_test',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'MOCK_OK',annotations:[]}]};
 const response={id:'resp_test',object:'response',created_at:Math.floor(Date.now()/1000),status:'completed',model,output:[msg],parallel_tool_calls:false,tool_choice:'auto',tools:[],usage:{input_tokens:8,output_tokens:3,total_tokens:11,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:0}}};
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
 let n=0;const send=o=>res.write('event: '+o.type+'\ndata: '+JSON.stringify({...o,sequence_number:n++})+'\n\n');
 send({type:'response.created',response:{...response,status:'in_progress',output:[],usage:null}});
 send({type:'response.output_item.added',output_index:0,item:{...msg,status:'in_progress',content:[]}});
 send({type:'response.content_part.added',item_id:msg.id,output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}});
 send({type:'response.output_text.delta',item_id:msg.id,output_index:0,content_index:0,delta:'MOCK_OK'});
 send({type:'response.output_text.done',item_id:msg.id,output_index:0,content_index:0,text:'MOCK_OK'});
 send({type:'response.content_part.done',item_id:msg.id,output_index:0,content_index:0,part:msg.content[0]});
 send({type:'response.output_item.done',output_index:0,item:msg});
 send({type:'response.completed',response});res.end()
}
async function runCodex(exe,codexHome,workdir){
 return new Promise(resolve=>{const env={...process.env,CODEX_HOME:codexHome,ATS_ISOLATED_SMOKE:'1'};for(const k of Object.keys(env))if(/^(OPENAI_API_KEY|OPENAI_ACCESS_TOKEN|CHATGPT_TOKEN|ANTHROPIC_API_KEY|DEEPSEEK_API_KEY)$/i.test(k))delete env[k];
 const p=spawn(exe,['exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only','--json','Reply MOCK_OK only. No tool calls.'],{cwd:workdir,env,windowsHide:true,stdio:['ignore','pipe','pipe']});let out='',err='';const timer=setTimeout(()=>{p.kill();resolve({code:null,out,err:'isolated CLI timeout'})},30000);p.stdout.on('data',b=>out=(out+b).slice(-30000));p.stderr.on('data',b=>err=(err+b).slice(-30000));p.on('error',e=>{clearTimeout(timer);resolve({code:-1,out:'',err:e.message})});p.on('close',code=>{clearTimeout(timer);resolve({code,out,err})});
 })
}
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ats-ui-'));console.log('isolated test folder:',dir);
 const host=await deviceKey(path.join(dir,'server'));const dev=await deviceKey(path.join(dir,'device'));const pub=utils.parseKey(dev.publicKey);const fp='SHA256:'+crypto.createHash('sha256').update(Buffer.from(host.publicKey.split(' ')[1],'base64')).digest('base64').replace(/=+$/,'');
 const sessions=new Set();let responseRequests=0;let correctResponseKey=false;let appChild;
 const api=http.createServer((req,res)=>{if(req.headers.authorization!=='Bearer mock-api-key-123'){res.writeHead(401);return res.end('{}')}if(req.url==='/v1/models'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({data:[{id:fixtureModel}]}))}if(req.url==='/v1/responses'&&req.method==='POST'){let s='';req.on('data',b=>s+=b);req.on('end',()=>{const body=JSON.parse(s);responseRequests++;correctResponseKey=true;responseSse(res,body.model||fixtureModel)});return}res.writeHead(404);res.end('{}')});
 const remotePort=await listen(api);
 const ssh=new Server({hostKeys:[fs.readFileSync(host.key)]},c=>{sessions.add(c);c.on('error',()=>{});c.on('close',()=>sessions.delete(c));c.on('authentication',ctx=>{if(ctx.username==='apiuser'&&ctx.method==='publickey'&&ctx.key.algo==='ssh-ed25519'&&ctx.key.data.equals(pub.getPublicSSH())&&(!ctx.signature||pub.verify(ctx.blob,ctx.signature,ctx.hashAlgo)===true))ctx.accept();else ctx.reject(['publickey'])});c.on('ready',()=>c.on('tcpip',(a,r,i)=>{if(i.destIP!=='127.0.0.1'||i.destPort!==remotePort)return r();const stream=a(),target=net.connect({host:'127.0.0.1',port:remotePort});stream.pipe(target).pipe(stream);target.on('error',()=>stream.destroy());stream.on('error',()=>target.destroy());stream.on('close',()=>target.destroy())}))});
 const sshPort=await listen(ssh),localPort=await freePort();
 const config={host:'127.0.0.1',user:'apiuser',sshPort,localPort,remotePort,fingerprint:fp,basePath:'/v1',model:fixtureModel,autoReconnect:true};
 const crashMode=process.env.ATS_CRASH_TEST==='1';const exe=crashMode?null:process.env.CODEX_TEST_EXE;atomic(path.join(dir,'smoke.json'),JSON.stringify({config,key:'mock-api-key-123',pauseForCodex:!!exe||crashMode}));
 try{
  const packaged=process.env.ATS_PACKAGED_EXE,electron=packaged||require('electron'),base=packaged?[]:[path.join(__dirname,'..')];const env={...process.env,ATS_ISOLATED_SMOKE:'1'};appChild=spawn(electron,[...base,'--isolated-test',dir,'--smoke-test','--disable-gpu'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let logs='';appChild.stdout.on('data',b=>logs=(logs+b).slice(-12000));appChild.stderr.on('data',b=>logs=(logs+b).slice(-12000));
  const ready=await waitFile(path.join(dir,'smoke-ready.json'),appChild);assert(ready.keyHelper);console.log('UI connected, auth helper returned synthetic API key');
  if(crashMode){const exited=new Promise(r=>appChild.once('exit',r));appChild.kill();await exited;for(let i=0;i<30;i++){try{await assertFree(localPort);break}catch{await sleep(150)}}await assertFree(localPort);assert(fs.existsSync(path.join(dir,'restore.json')));appChild=spawn(electron,[...base,'--isolated-test',dir,'--recover-smoke','--disable-gpu'],{env,windowsHide:true,stdio:['ignore','ignore','ignore']});const result=await waitFile(path.join(dir,'recovery-result.json'),appChild);assert(result.ok);console.log('PASS: forced application termination, no orphan SSH, fresh process restored original configuration with DPAPI');return}
  let codexResult;if(exe){codexResult=await runCodex(exe,path.join(dir,'fake-codex'),dir);fs.writeFileSync(path.join(dir,'codex-log.txt'),codexResult.out+'\n'+codexResult.err);console.log('real Codex mock endpoint:',JSON.stringify({exit:codexResult.code,responseRequests,correctResponseKey,receivedMock:codexResult.out.includes('MOCK_OK')}));fs.writeFileSync(path.join(dir,'codex-check-done'),'done')}
  const result=await waitFile(path.join(dir,'smoke-result.json'),appChild);if(!result.ok)throw Error(JSON.stringify(result));console.log(JSON.stringify(result));await assertFree(localPort);if(exe){assert(correctResponseKey&&responseRequests>0,'Codex did not hit local mock API');assert(codexResult.code===0&&codexResult.out.includes('MOCK_OK'),'Codex mock exchange incomplete; see local log')}
  console.log('PASS: hidden Electron UI, real tunnel, secure API helper, config restored and port released');
 }catch(e){console.error(e.message);const f=path.join(dir,'smoke-result.json');if(fs.existsSync(f))console.error(fs.readFileSync(f,'utf8'));process.exitCode=1}
 finally{if(appChild&&appChild.exitCode===null){await Promise.race([new Promise(r=>appChild.once('exit',r)),sleep(5000)]);if(appChild.exitCode===null)appChild.kill()}for(const c of sessions)c.end();ssh.close();api.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
