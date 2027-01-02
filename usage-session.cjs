'use strict';
const {EventEmitter}=require('node:events'),{randomUUID}=require('node:crypto');
const {BrowserWindow,session}=require('electron');
const {UsageError,finiteWorkspace,getMember,readPersonalUsage,usageMessage}=require('./sublane-usage.cjs');
// Separate in-memory Chromium partition per connection; only the verified session cookie is sealed by the OS vault. Passwords are never handled.
class UsageSession extends EventEmitter{
 constructor({connected,port,key,parent,hidden=false,identity=()=>null,vault=null}){super();Object.assign(this,{connected,port,key,parent,hidden,identity,vault});this.resumePromise=null;this.ses=null;this.origin=null;this.loginWin=null;this.loginTimer=null;this.timer=null;this.generation=0;this.pending=false;this.abort=null;this.workspace=1;this.logged=false;this.period=1;this.snapshot=null;this.state='disconnected';this.message='请先连接通道'}
 status(){return {state:this.state,message:this.message,period:this.period,logged:this.logged,snapshot:this.snapshot,saved:!!this.vault?.has()}}
 update(state,message){this.state=state;this.message=message;this.emit('state',this.status())}
 connectedState(){if(this.state!=='disconnected')return;this.update('login',this.vault?.has()?'正在恢复已保存的用量登录':'用量统计可选，需要登录 SubLane 本人账户');const generation=this.generation;const action=this.resume(generation).catch(e=>{if(generation===this.generation)this.update('error',usageMessage(e))});this.resumePromise=action;void action.finally(()=>{if(this.resumePromise===action)this.resumePromise=null})}
 async ensureSession(){
  if(this.ses)return;
  const opening=this.generation;this.origin='http://127.0.0.1:'+this.port();
  const origin=this.origin,ses=session.fromPartition('sublane-usage-'+randomUUID(),{cache:false});this.ses=ses;
  await ses.setProxy({mode:'direct'});
  if(opening!==this.generation||!this.connected())throw new UsageError('disconnected');
  ses.setPermissionCheckHandler(()=>false);ses.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  ses.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>{try{const u=new URL(details.url);callback({cancel:u.origin!==origin&&u.protocol!=='data:'&&u.protocol!=='blob:'})}catch{callback({cancel:true})}});
 }
 async persist(generation){
  if(!this.vault||!this.identity())return;
  const cookies=await this.ses.cookies.get({url:this.origin,name:'sublane_session'});
  if(generation!==this.generation||!this.connected())return;
  const c=cookies.find(c=>c.name==='sublane_session'&&c.httpOnly&&c.path==='/'&&/^[A-Za-z0-9_-]{20,512}$/.test(c.value)&&Number.isFinite(c.expirationDate)&&c.expirationDate>Date.now()/1000);
  if(c){this.vault.save({binding:this.identity(),workspace:this.workspace,value:c.value,secure:!!c.secure,expires:Math.min(c.expirationDate,Date.now()/1000+43200)});}
 }
 startTimer(){clearInterval(this.timer);this.timer=setInterval(()=>{if(this.logged&&this.connected())void this.refresh()},60000);this.timer.unref?.()}
 async resume(generation){
  if(!this.vault?.has())return;
  let saved;try{saved=this.vault.load()}catch{this.vault.clear();if(generation===this.generation)this.update('login','登录信息无法恢复，请重新登录');return}
  if(!saved||saved.binding!==this.identity()||!Number.isFinite(saved.expires)||saved.expires<=Date.now()/1000||!(/^[A-Za-z0-9_-]{20,512}$/.test(saved.value))){this.vault.clear();if(generation===this.generation)this.update('login','登录已过期或连接已更换，请重新登录');return}
  await this.ensureSession();if(generation!==this.generation||!this.connected())return;
  await this.ses.cookies.set({url:this.origin,name:'sublane_session',value:saved.value,httpOnly:true,secure:!!saved.secure,path:'/',sameSite:'lax',expirationDate:saved.expires});
  const ws=finiteWorkspace(saved.workspace);
  try{await getMember(this.get.bind(this),ws)}catch(e){if(generation!==this.generation)return;if(['login_required','member_required','workspace_required'].includes(e.code)){this.reset(false);this.update('login','登录已过期，请重新登录');return}throw e}
  if(generation!==this.generation)return;
  this.workspace=ws;this.logged=true;this.update('loading','已恢复登录，正在读取本人用量');await this.refresh();if(this.logged&&generation===this.generation)this.startTimer()
 }
 reset(disconnected=false){
  if(!disconnected)this.vault?.clear();
  ++this.generation;this.abort?.abort();this.abort=null;clearInterval(this.loginTimer);clearInterval(this.timer);this.loginTimer=this.timer=null;
  if(this.loginWin&&!this.loginWin.isDestroyed())this.loginWin.destroy();this.loginWin=null;
  const s=this.ses;this.ses=null;this.origin=null;this.logged=false;this.pending=false;this.snapshot=null;
  if(s){void s.clearStorageData().catch(()=>{});void s.clearCache().catch(()=>{})}
  this.update(disconnected?'disconnected':'login',disconnected?(this.vault?.has()?'已保存用量登录，下次连接自动恢复':'请先连接通道'):'统计登录已退出，需要时重新登录');
 }
 async open(){
  if(!this.connected())throw new UsageError('disconnected');
  if(this.resumePromise)await this.resumePromise;
  const secret=this.key();if(typeof secret!=='string'||!/^sl_[A-Za-z0-9_-]{43}$/.test(secret))throw new UsageError('not_sublane_key');
  if(this.loginWin&&!this.loginWin.isDestroyed()){this.loginWin.show();this.loginWin.focus();return}
  if(this.logged){await this.refresh();return}
  await this.ensureSession();
  const origin=this.origin,version=++this.generation;
  const w=new BrowserWindow({width:880,height:680,minWidth:530,minHeight:480,show:!this.hidden,parent:this.parent(),title:'SubLane 登录（仅用于本人用量）',webPreferences:{session:this.ses,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  this.loginWin=w;
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  const prevent=(event,url)=>{try{if(new URL(url).origin!==origin)event.preventDefault()}catch{event.preventDefault()}};
  w.webContents.on('will-navigate',prevent);w.webContents.on('will-redirect',prevent);
  w.on('closed',()=>{if(this.loginWin===w)this.loginWin=null;clearInterval(this.loginTimer);this.loginTimer=null;if(!this.logged&&version===this.generation)this.update('login','登录未完成，可重新打开')});
  this.update('opening','请在独立登录窗口登录自己的 SubLane 账号');
  let checking=false;
  const check=async()=>{if(checking||version!==this.generation||w.isDestroyed())return;checking=true;try{
    if(new URL(w.webContents.getURL()).origin!==origin)return;
    // Read only the current numeric workspace selection, never password fields or browser cookies.
    const raw=await w.webContents.executeJavaScript('Number(sessionStorage.getItem("sublane.workspace"))||1');
    const ws=finiteWorkspace(raw);await getMember(this.get.bind(this),ws);
    if(version!==this.generation)return;
    this.workspace=ws;this.logged=true;try{await this.persist(version)}catch{/* login remains valid in memory */}if(version!==this.generation)return;clearInterval(this.loginTimer);this.loginTimer=null;w.close();this.update('loading','正在读取本人设备密钥的用量');await this.refresh();
    if(this.logged&&version===this.generation)this.startTimer()
  }catch(e){if(version!==this.generation)return;if(e.code==='member_required'){this.update('error',usageMessage(e))}else if(e.code==='workspace_required'){this.update('opening',usageMessage(e))}else if(e.code==='login_required'){this.update('opening','等待完成网页登录（含二次验证）')}else{this.update('error','无法确认登录：'+usageMessage(e))}}finally{checking=false}};
  this.loginTimer=setInterval(()=>void check(),2000);this.loginTimer.unref?.();
  w.webContents.on('did-finish-load',()=>void check());w.webContents.on('did-navigate-in-page',()=>void check());
  try{await w.loadURL(origin+'/login')}catch(e){if(w.isDestroyed()||version!==this.generation)return;this.update('error','登录页面打开失败，请检查服务器。');throw new UsageError('http_error')}
 }
 async get(rel,workspace,signal){
  if(!this.ses||!this.origin||!this.connected())throw new UsageError('disconnected');
  // No arbitrary renderer-provided URL or administration endpoint. All read-only requests are fixed below.
  if(!(/^\/api\/auth\/state$/.test(rel)||/^\/api\/keys\?page=\d+&limit=100&include_revoked=false$/.test(rel)||/^\/api\/me\/usage\?days=(1|7|30)&key_id=\d+&include_keys=1$/.test(rel)||/^\/api\/me\/usage\?days=(1|7|30)$/.test(rel)||/^\/api\/me\/requests\?cursor=\d+&key_id=\d+&from=\d+&until=\d+$/.test(rel)||rel==='/api/pricing'))throw new UsageError('unknown');
  const controller=new AbortController();const stop=()=>controller.abort();if(signal?.aborted)stop();signal?.addEventListener('abort',stop,{once:true});const timeout=setTimeout(stop,7000);
  try{
   const res=await this.ses.fetch(this.origin+rel,{method:'GET',credentials:'include',redirect:'error',cache:'no-store',headers:{Accept:'application/json','X-SubLane-Workspace':String(finiteWorkspace(workspace))},signal:controller.signal});
   if(res.status===401||res.status===403)throw new UsageError('login_required');if(!res.ok)throw new UsageError('http_error');
   const reader=res.body?.getReader();if(!reader)throw new UsageError('invalid_response');let bytes=0,buffers=[];
   for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2*1024*1024){await reader.cancel();throw new UsageError('invalid_response')}buffers.push(Buffer.from(value))}
   try{return JSON.parse(Buffer.concat(buffers).toString('utf8'))}catch{throw new UsageError('invalid_response')}
  }catch(e){if(e instanceof UsageError)throw e;if(controller.signal.aborted)throw new UsageError('timeout');throw new UsageError('http_error')}
  finally{clearTimeout(timeout);signal?.removeEventListener('abort',stop)}
 }
 async refresh(){
  if(!this.connected())throw new UsageError('disconnected');if(!this.logged){await this.open();return this.status()}if(this.pending)return this.status();
  this.pending=true;const generation=this.generation,abort=new AbortController();this.abort=abort;
  this.update('loading','正在刷新本人用量');
  try{const data=await readPersonalUsage(this.get.bind(this),this.key(),this.period,this.workspace,abort.signal);if(generation!==this.generation)return this.status();this.snapshot=data;this.update('ready',data.scope==='key'?'仅当前设备 API Key · 参考成本':'本人账号全部 Key · 当前服务器不支持单 Key 汇总');}
  catch(e){if(generation!==this.generation)return this.status();if(['login_required','identity_changed','member_required'].includes(e.code)){this.reset(false);this.update('error',usageMessage(e))}else{this.snapshot=null;this.update('error',usageMessage(e));}}
  finally{if(this.abort===abort){this.abort=null;this.pending=false}}
  return this.status();
 }
 keyChanged(){
  this.snapshot=null;if(this.logged){++this.generation;this.abort?.abort();this.abort=null;this.pending=false;this.update('loading','API Key 已更换，正在重新核对本人用量');void this.refresh().catch(e=>this.update('error',usageMessage(e)))}else this.emit('state',this.status())
 }
 async setPeriod(days){if(![1,7,30].includes(days))throw new UsageError('usage_period');this.period=days;this.snapshot=null;if(this.logged){if(this.pending){++this.generation;this.abort?.abort();this.abort=null;this.pending=false}await this.refresh()}else this.emit('state',this.status());return this.status()}
}
module.exports={UsageSession};
