'use strict';
const {EventEmitter}=require('node:events');
class Controller extends EventEmitter{
 constructor({prepare,spawnGuard,probe,txn,helper,pause=ms=>new Promise(r=>setTimeout(r,ms)),retryDelay=n=>Math.min(60000,1000*2**Math.min(n-1,6)),monitorMs=30000}){
 super();Object.assign(this,{prepare,spawnGuard,probe,txn,helper,pause,retryDelay,monitorMs});this.state='disconnected';this.reason='';this.desired=false;this.generation=0;this.guard=null;this.config=null;this.key=null;this.attempt=0;this.retryTimer=null;this.monitor=null;this.pending=null;this.everConnected=false;this.rotating=false;this.keyEpoch=0;
 }
 update(state,reason=''){this.state=state;this.reason=reason;this.emit('state',this.status())}
 status(){return {state:this.state,reason:this.reason,desired:this.desired,attempt:this.attempt}}
 restore(){try{this.txn.restore();return true}catch(e){this.desired=false;this.update('error',e.message);return false}}
 recover(){if(!this.restore())return false;this.update('disconnected','上次配置已核对，可重新连接');return true}
 clearTimers(){clearTimeout(this.retryTimer);clearInterval(this.monitor);this.retryTimer=this.monitor=null}
 async closeGuard(){const g=this.guard;this.guard=null;if(g){try{await g.stop()}catch{}}}
 async connect(config,key){
  if(this.desired||this.pending)return;
  if(!this.restore())return;
  this.config=config;this.key=key;this.desired=true;this.attempt=0;this.everConnected=false;
  await this.tryConnect(++this.generation);
 }
 async tryConnect(generation){
  if(!this.desired||generation!==this.generation)return;
  this.update(this.attempt?'reconnecting':'connecting',this.attempt?'正在尝试重新连接':'正在核验主机与端口');
  const task=(async()=>{try{
    const args=await this.prepare(this.config);if(!this.desired||generation!==this.generation)return;
    const guard=this.spawnGuard(this.config,args);this.guard=guard;
    guard.onLost(()=>{if(this.guard===guard&&generation===this.generation&&this.state==='connected')void this.lost(generation,'SSH 连接中断')});
    await guard.ready;if(!this.desired||generation!==this.generation){await guard.stop();return}
    await this.probe(this.config,this.key);
    if(!this.desired||generation!==this.generation)return;
    if(!guard.alive())throw Error('SSH 已关闭');
    this.txn.activate(this.config,this.helper);
    this.everConnected=true;this.attempt=0;this.update('connected','API 可用，Codex 新会话使用此通道；模型由 Codex 选择');
    let failures=0,checking=false;
    this.monitor=setInterval(async()=>{if(checking||!this.desired||generation!==this.generation)return;checking=true;const epoch=this.keyEpoch;try{await this.probe(this.config,this.key);if(epoch===this.keyEpoch)failures=0}catch{if(epoch===this.keyEpoch&&!this.rotating&&++failures>=2&&this.guard===guard&&generation===this.generation)void this.lost(generation,'API 连续健康检查失败')}finally{checking=false}},this.monitorMs);
    this.monitor.unref?.();
   }catch(e){if(generation!==this.generation)return;await this.closeGuard();if(!this.restore())return;this.schedule(generation,e.message);}
  })();this.pending=task;try{await task}finally{if(this.pending===task)this.pending=null}
 }
 async lost(generation,why){
  if(generation!==this.generation||!this.desired)return;
  this.clearTimers();const next=++this.generation;
  const ok=this.restore();await this.closeGuard();if(ok)this.schedule(next,why);
 }
 schedule(generation,message){
  if(!this.desired||generation!==this.generation)return;
  if(!this.everConnected||!this.config.autoReconnect||/指纹不匹配|主机指纹校验失败|端口已被占用|HTTP (401|403)|未包含所选模型|SSH 公钥认证失败|SSH 工具不可用/.test(message)){this.desired=false;this.key=null;this.update('error',message);return}
  this.attempt++;const wait=this.retryDelay(this.attempt);this.update('reconnecting',message+'，'+Math.ceil(wait/1000)+' 秒后重试');
  this.retryTimer=setTimeout(()=>{this.retryTimer=null;void this.tryConnect(generation)},wait);
 }
 async rotateKey(key,save,verify=this.probe){
  if(this.rotating||this.state!=='connected'||!this.guard?.alive())throw Error('连接尚未稳定，请稍后再更换 API Key');
  this.rotating=true;const generation=this.generation,guard=this.guard;try{
   await verify(this.config,key);
   if(this.generation!==generation||this.state!=='connected'||this.guard!==guard||!guard.alive())throw Error('连接状态已变化，未更换 API Key');
   save(key);this.key=key;this.keyEpoch++;
  }finally{this.rotating=false}
 }
 async disconnect(){
  this.desired=false;++this.generation;this.clearTimers();this.key=null;
  const ok=this.restore();await this.closeGuard();
  if(ok)this.update('disconnected','已恢复连接前的 Codex 配置');
 }
}
module.exports={Controller};
