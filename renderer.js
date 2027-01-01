'use strict';
const $=id=>document.getElementById(id),fields=['host','sshPort','user','fingerprint','localPort','remotePort','basePath','model','autoReconnect'];
let current={state:'disconnected',desired:false},config={},hasKey=false,busy=false;
const labels={connected:'已连接',connecting:'连接中',reconnecting:'重连中',error:'需要检查',disconnected:'未连接'};
function msg(s=''){$('message').textContent=s}
function render(s){current=s;$('badge').className='pill '+s.state;$('status').textContent=labels[s.state];$('reason').textContent=s.reason||'只转发指定端口，不影响其他网络。';$('toggle').textContent=s.desired?'断开并恢复':'连接';$('toggle').classList.toggle('active',s.desired);$('toggle').disabled=busy&&!s.desired;$('save').disabled=s.desired||busy;for(const k of fields)$(k).disabled=s.desired;$('apiKey').disabled=s.desired;$('modelLabel').textContent=config.model||'尚未设置模型';$('endpoint').textContent=config.host?'127.0.0.1:'+config.localPort+(config.basePath||''):'配置完成后，一键连接'}
function readFields(){const v={};for(const k of fields)v[k]=k==='autoReconnect'?$(k).checked:$(k).value;return v}
async function call(fn,...a){const r=await fn(...a);if(!r.ok)throw Error(r.error);return r.data}
async function init(){try{const r=await call(window.tunnel.read);config=r.config;hasKey=r.hasKey;for(const k of fields)if(k==='autoReconnect')$(k).checked=!!config[k];else $(k).value=config[k]??'';$('keyStatus').textContent=r.publicKey?'已生成':'未生成';$('secretStatus').textContent=hasKey?'API Key 已安全保存，留空保持不变。':'仅保存在系统加密存储。';$('settings').open=!config.host||!hasKey;render(r.status);if(r.isolated)msg('隔离测试模式：不会修改真实 Codex 配置。')}catch(e){msg(e.message)}}
$('gen').onclick=async()=>{try{await call(window.tunnel.key);$('keyStatus').textContent='已生成';msg('设备密钥已生成；请复制公钥交给管理员。')}catch(e){msg(e.message)}};
$('copy').onclick=async()=>{try{await call(window.tunnel.copy);msg('公钥已复制。')}catch(e){msg(e.message)}};
$('save').onclick=async()=>{busy=true;render(current);try{const newConfig=readFields();const r=await call(window.tunnel.save,newConfig,$('apiKey').value);hasKey=r.hasKey;config=newConfig;$('apiKey').value='';$('secretStatus').textContent=hasKey?'API Key 已安全保存，留空保持不变。':'尚未配置 API Key。';$('settings').open=false;msg('设置已保存。')}catch(e){msg(e.message)}finally{busy=false;render(current)}};
$('toggle').onclick=async()=>{if(busy&&!current.desired)return;if(!current.desired&&(!config.host||!hasKey)){$('settings').open=true;msg('请先完成并保存连接设置。');return}const wasDesired=current.desired;if(!wasDesired){busy=true;render({...current,desired:true,state:'connecting'})}try{render(await call(wasDesired?window.tunnel.disconnect:window.tunnel.connect));msg()}catch(e){msg(e.message);if(!wasDesired)render({...current,desired:false,state:'error'})}finally{busy=false;render(current)}};
$('quit').onclick=()=>window.tunnel.quit();
window.tunnel.onState(render);init();
