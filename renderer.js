'use strict';
const $=id=>document.getElementById(id),fields=['host','sshPort','user','fingerprint','localPort','remotePort','basePath','autoReconnect'];
let usageState={state:'disconnected',period:1,snapshot:null,logged:false},current={state:'disconnected',desired:false},config={},hasKey=false;
const active=new Set();let exclusive=0,toggleOp=null,feedbackSeq=0,toggleSeq=0;
const labels={connected:'已连接',connecting:'连接中',reconnecting:'自动重连中',error:'需要检查',disconnected:'未连接'};
function feedback(kind,title,message=''){
 const box=$('feedback');box.dataset.kind=kind;$('feedbackTitle').textContent=title;$('message').textContent=message||title;
 $('feedbackIcon').textContent=({busy:'◌',success:'✓',error:'!',info:'i',idle:'●'})[kind]||'●';
}
function msg(message){feedback('info','操作提示',message)}
function showError(e){feedback('error','操作失败',e?.message||'发生未知错误，请导出诊断。')}
function lock(id,disabled){const el=$(id);if(el)el.disabled=!!disabled||active.has(el)}
function render(s=current){
 current=s;$('badge').className='pill '+s.state;$('status').textContent=labels[s.state]||'未知状态';
 $('reason').textContent=s.reason||'只转发指定端口，不影响其他网络。';
 const stable=s.state==='connected',locked=s.desired||exclusive>0||!!toggleOp;
 $('toggle').textContent=toggleOp==='disconnect'?'正在断开并恢复…':s.desired?(stable?'断开并恢复':'取消连接'):toggleOp?'正在连接…':'连接';
 $('toggle').classList.toggle('active',s.desired);$('toggle').disabled=exclusive>0||toggleOp==='disconnect'||(toggleOp==='connect'&&!s.desired);
 for(const k of fields)$(k).disabled=locked;$('apiKey').disabled=locked;
 for(const id of ['save','saveSimpleKey','chooseProfile','importProfile','gen','issueProfile','saveTemplate','loadTemplate','bootstrap'])lock(id,locked);
 lock('copy',false);lock('rotateKey',exclusive>0||!!toggleOp||(s.desired&&!stable));$('newApiKey').disabled=$('rotateKey').disabled;
 $('connectionLabel').textContent=stable?'通道已就绪':config.host?'服务器连接':'尚未配置连接';
 $('endpoint').textContent=config.host?'127.0.0.1:'+config.localPort+(config.basePath||''):'导入配置后，一键连接';
 $('keyManage').hidden=!config.host||!hasKey;$('keySummary').textContent=hasKey?'已保存 · 可更换':'未保存';
 document.querySelector('.quick').hidden=!!config.host;$('quickSecret').hidden=!config.host||hasKey;
 $('secretStatus').textContent=hasKey?'API Key 已安全保存。如需更换可在上方单独操作。':'仅保存在系统加密存储。';
 usageControls();
}
function readFields(){const v={};for(const k of fields)v[k]=k==='autoReconnect'?$(k).checked:$(k).value;return v}
function setFields(c){for(const k of fields)if(k==='autoReconnect')$(k).checked=!!c[k];else $(k).value=c[k]??''}
async function call(fn,...args){const r=await fn(...args);if(!r.ok)throw Error(r.error);return r.data}
function result(kind,title,message){return {kind,title,message}}
async function action(el,pending,fn,{exclusiveAction=false}={}){
 if(typeof el==='string')el=$(el);if(el.disabled||active.has(el))return;
 const id=++feedbackSeq,old=el.tagName==='BUTTON'?el.textContent:null;active.add(el);if(exclusiveAction)exclusive++;
 el.disabled=true;el.setAttribute('aria-busy','true');if(old!==null)el.textContent=pending+'…';feedback('busy',pending,'正在处理，请稍候。');render();
 try{const r=await fn();if(id===feedbackSeq){if(typeof r==='string')feedback('success','操作成功',r);else if(r)feedback(r.kind,r.title,r.message);else feedback('success','操作完成','操作已完成。')}}
 catch(e){if(id===feedbackSeq)showError(e)}
 finally{active.delete(el);if(exclusiveAction)exclusive--;el.removeAttribute('aria-busy');if(old!==null)el.textContent=old;el.disabled=false;render()}
}
function bind(id,pending,fn,opts){$(id).onclick=()=>action(id,pending,fn,opts)}
async function loadConfig(){
 const r=await call(window.tunnel.read);config=r.config;hasKey=r.hasKey;setFields(config);
 $('keyStatus').textContent=r.publicKey?'已生成':'未生成';render(r.status);if(r.usage)renderUsage(r.usage);return r
}
async function init(){try{const r=await loadConfig();$('settings').open=false;$('importForm').hidden=true;document.body.dataset.ready='true';if(r.isolated)feedback('info','隔离测试模式','不会修改真实 Codex 配置。')}catch(e){showError(e)}}
bind('chooseProfile','选择连接包',async()=>{const r=await call(window.tunnel.chooseProfile);$('importForm').hidden=!r.selected;$('profilePass').value='';if(r.selected){$('profilePass').focus();return result('info','文件已选中','输入配对密码后点击导入配置。')}return result('info','已取消','未更改现有配置。')});
bind('importProfile','正在导入连接包',async()=>{try{const r=await call(window.tunnel.importProfile,$('profilePass').value);if(!r.imported)return result('info','已取消导入','原有配置未改变。');await loadConfig();$('importForm').hidden=true;if(!hasKey)$('simpleApiKey').focus();return hasKey?'连接包已导入，现在可以连接。':'连接包已导入，请填写当前设备的 API Key。'}finally{$('profilePass').value=''}},{exclusiveAction:true});
bind('saveSimpleKey','保存 API Key',async()=>{const k=$('simpleApiKey').value;if(!k)throw Error('请填写 API Key');try{const r=await call(window.tunnel.rotateKey,k);hasKey=r.hasKey;return 'API Key 已保存，连接时将自动验证。'}finally{$('simpleApiKey').value=''}},{exclusiveAction:true});
bind('rotateKey','验证新 API Key',async()=>{const k=$('newApiKey').value;if(!k)throw Error('请填写新的 API Key');try{const r=await call(window.tunnel.rotateKey,k);hasKey=r.hasKey;return r.verified?'新 API Key 验证通过并已保存，SSH 未断开。已有 Codex 会话可能需重新开启。':'新 API Key 已保存，下一次连接时验证。'}catch(e){throw Error(e.message+'；原 Key 未被替换。')}finally{$('newApiKey').value=''}},{exclusiveAction:true});
$('showAdvanced').onclick=()=>{$('settings').open=true;$('settings').scrollIntoView({block:'start'});feedback('info','连接设置已打开','请填写服务器参数。')};
bind('loadTemplate','读取服务器模板',async()=>{const c=await call(window.tunnel.adminTemplate);if(!c)return result('info','暂无模板','请先填写服务器参数并保存模板。');setFields(c);$('settings').open=true;return '模板已填入高级设置，未修改本机连接。'});
bind('saveTemplate','保存服务器模板',async()=>{await call(window.tunnel.saveAdminTemplate,readFields());return '管理员模板已保存，下次可直接读取。'});
bind('bootstrap','生成初始化脚本',async()=>{$('bootstrapScript').value=await call(window.tunnel.bootstrapCommand,$('user').value,$('remotePort').value);$('bootstrapScript').hidden=false;$('copyBootstrap').hidden=false;return '脚本已生成；阅读确认后在可信服务器终端执行。'});
for(const [id,field,name] of [['copyBootstrap','bootstrapScript','初始化脚本'],['copyPass','issuedPass','配对密码'],['copyRegister','registerScript','登记脚本'],['copyRevoke','revokeScript','撤销脚本']])bind(id,'复制'+name,async()=>{await call(window.tunnel.copyText,$(field).value);return name+'已复制到剪贴板。'});
async function loadLedger(){const rows=await call(window.tunnel.adminLedger);const els=rows.map(row=>{const d=document.createElement('div');d.className='ledger-row';const title=document.createElement('p');title.textContent=row.label+' · '+new Date(row.issuedAt).toLocaleDateString();for(const [name,script] of [['登记',row.register],['撤销',row.revoke]]){const b=document.createElement('button');b.className='secondary';b.textContent='复制'+name;b.onclick=()=>action(b,'复制'+name,async()=>{await call(window.tunnel.copyText,script);return name+'脚本已复制到剪贴板。'});if(!d.contains(title))d.append(title);d.append(b)}return d});if(!els.length){const e=document.createElement('p');e.textContent='暂无发放记录';els.push(e)}$('ledgerList').replaceChildren(...els);return rows.length}
bind('reloadLedger','刷新设备列表',async()=>{const n=await loadLedger();return '已读取 '+n+' 条设备发放记录。'});
bind('issueProfile','生成连接包',async()=>{$('issuedResult').hidden=true;$('issuedPass').value='';$('registerScript').value='';$('revokeScript').value='';try{const r=await call(window.tunnel.issueProfile,readFields(),$('deviceName').value,$('issueApiKey').value);if(!r.saved)return result('info','已取消保存','未发放新设备。');$('issuedPass').value=r.passphrase;$('registerScript').value=r.register;$('revokeScript').value=r.revoke;$('issuedId').textContent='设备授权编号：'+r.id;$('issuedResult').hidden=false;try{await loadLedger()}catch{}return '连接包已保存，请登记公钥后再发放。'}finally{$('issueApiKey').value=''}},{exclusiveAction:true});
bind('gen','生成设备密钥',async()=>{await call(window.tunnel.key);$('keyStatus').textContent='已生成';return '设备密钥已就绪。请复制公钥交给管理员。'},{exclusiveAction:true});
bind('copy','复制公钥',async()=>{await call(window.tunnel.copy);return '公钥已复制到剪贴板。'});
bind('save','保存连接设置',async()=>{const c=readFields();const r=await call(window.tunnel.save,c,$('apiKey').value);hasKey=r.hasKey;config=c;$('apiKey').value='';$('settings').open=false;return '连接设置已保存。'},{exclusiveAction:true});
async function toggleConnection(forceDisconnect=false){
 if($('toggle').disabled)return;
 if(!forceDisconnect&&!current.desired&&(!config.host||!hasKey)){if(!config.host){document.querySelector('.quick').hidden=false;document.querySelector('.quick').scrollIntoView({block:'nearest'})}else{$('quickSecret').hidden=false;$('simpleApiKey').focus()}feedback('error','暂时无法连接',!config.host?'请先导入或保存连接配置。':'请先保存设备 API Key。');return}
 const op=forceDisconnect||current.desired?'disconnect':'connect',id=++feedbackSeq,seq=++toggleSeq;toggleOp=op;feedback('busy',op==='connect'?'正在连接':'正在断开','正在核验连接或恢复 Codex 配置，请稍候。');render();
 try{const r=await call(op==='connect'?window.tunnel.connect:window.tunnel.disconnect);if(seq!==toggleSeq)return;render(r);if(id!==feedbackSeq)return;if(r.state==='error')feedback('error','连接操作失败',r.reason);else if(r.state==='connected')feedback('success','连接成功','SSH 和 API 检查通过，Codex 新会话使用此通道。');else if(r.state==='disconnected')feedback('success','已断开','Codex 连接配置已恢复。');else feedback('info',labels[r.state],r.reason)}
 catch(e){if(id===feedbackSeq)showError(e)}finally{if(seq===toggleSeq){toggleOp=null;render()}}
}
$('toggle').onclick=()=>toggleConnection();
bind('diagnostic','导出诊断报告',async()=>{const r=await call(window.tunnel.diagnostic);return r.saved?'脱敏诊断报告已保存。':result('info','已取消导出','未生成文件。')});
$('quit').onclick=()=>{feedback('busy','正在安全退出','恢复 Codex 配置并关闭隧道。');window.tunnel.quit().catch(showError)};
async function refreshEnv(announce=false){
 const check=async()=>{$('environmentSummary').textContent='检查中';try{const r=await call(window.tunnel.environment);for(const [k,x] of [['SSH',r.ssh],['Codex',r.codex]]){const e=$('env'+k),v=$('env'+k+'Version'),g=$(k==='SSH'?'sshGuide':'codexGuide');e.textContent=x.state==='ready'?'已就绪':x.state==='detected'?'已检测':'缺失';e.className='env-state '+x.state;v.textContent=x.version==='unknown'?'版本未确定':x.version;g.hidden=x.state==='ready'}const ok=r.ssh.state==='ready'&&r.codex.state!=='missing';$('environmentSummary').textContent=ok?'正常':'需要检查';if(!ok)$('environment').open=true;return ok?'环境检查完成，SSH 与 Codex 已检测。':result('info','环境需要检查','请按提示处理缺少的组件。')}catch(e){$('environmentSummary').textContent='检查失败';throw e}};
 if(announce)return action('refreshEnv','检查运行环境',check);try{await check()}catch(e){showError(e)}
}
$('refreshEnv').onclick=()=>refreshEnv(true);
bind('sshGuide','打开 SSH 指引',async()=>{await call(window.tunnel.installGuide,'ssh');return '已请求打开官方 SSH 安装指引。'});
bind('codexGuide','打开 Codex 指引',async()=>{await call(window.tunnel.installGuide,'codex');return '已请求打开官方 Codex 安装指引。'});
function usageControls(){const u=usageState;lock('usageLogin',current.state!=='connected'||u.logged);lock('usageRefresh',!u.logged||u.state==='loading');lock('usageLogout',!u.logged&&u.state!=='opening'&&u.state!=='error');lock('speedTest',current.state!=='connected');$('usagePeriod').disabled=active.has($('usagePeriod'))||u.state==='loading';}
function renderUsage(u){
 const prev=usageState;usageState=u;const n=v=>Number.isSafeInteger(v)?v.toLocaleString('zh-CN'):'—';const login=u.logged?(u.state==='error'?'已登录 · 统计失败':u.state==='loading'?'已登录 · 正在读取':'已登录'):(u.state==='opening'?'登录中 · 请在窗口完成':u.state==='error'?'登录或验证失败':'未登录用量账号');
 $('usageLoginStatus').textContent=login;$('usageLoginStatus').dataset.kind=u.state==='error'?'error':u.logged?'success':u.state==='opening'?'busy':'idle';
 $('apiLatency').textContent=!Number.isFinite(u.latencyMs)?'—':u.latencyMs+' ms';$('sshLatency').textContent=!Number.isFinite(u.handshakeMs)?'—':u.handshakeMs+' ms';
 $('usageHeadline').textContent=(Number.isFinite(u.latencyMs)?'API '+u.latencyMs+' ms · ':'')+(u.logged?'已登录':u.state==='opening'?'登录中':u.state==='error'?'需检查':'未登录');
 $('usagePeriod').value=String(u.period);const s=u.snapshot;$('usageZone').textContent=s?s.timeZone:u.logged?'待统计':'未登录';
 $('usageInput').textContent=n(s?.inputTokens);$('usageOutput').textContent=n(s?.outputTokens);$('usageCached').textContent=n(s?.cachedTokens);$('usageCost').textContent=s?.estimateUsd==null?'—':(s.costStatus==='partial'?'部分 ':'')+'$'+s.estimateUsd.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6});
 let note=u.message||'';if(s){note+=' · 请求 '+n(s.requests);if(s.coveragePartial)note+=' · 时间覆盖不完整';if(s.requests!==null&&[s.reported.input,s.reported.output,s.reported.cached].some(x=>x!==s.requests))note+=' · 部分 Token 未上报';if(u.state!=='ready')note+=' · 上次缓存结果';note+=' · 非账单 · '+new Date(s.updatedAt).toLocaleTimeString('zh-CN')}$('usageInfo').textContent=note;usageControls();if(u.logged&&!prev.logged&&!active.has($('usageLogin')))feedback('success','用量账号已登录','正在核对当前 Key 的用量。');if(u.state==='error'&&prev.state!=='error'&&!active.has($('usageLogin'))&&!active.has($('usageRefresh'))&&!active.has($('rotateKey')))feedback('error',u.logged?'已登录，但统计失败':'登录或统计失败',u.message||'请检查账号。')
}
function usageResult(u,ok){renderUsage(u);if(u.state==='error')return result('error',u.logged?'已登录，但统计失败':'登录或统计失败',u.message||'请检查账号及 Key。');if(u.state==='opening'||(!u.logged&&u.state==='login'))return result('info','等待登录',u.message||'请在登录窗口完成。');if(u.state==='loading')return result('info','正在读取用量',u.message);return ok}
bind('usageLogin','打开用量登录',async()=>usageResult(await call(window.tunnel.usageLogin),'已登录本人账号。'));
bind('usageRefresh','刷新本人用量',async()=>usageResult(await call(window.tunnel.usageRefresh),'本人用量已刷新。'));
bind('usageLogout','退出用量登录',async()=>{renderUsage(await call(window.tunnel.usageLogout));return '已退出用量统计登录，隧道仍保持原状态。'});
$('usagePeriod').onchange=()=>action('usagePeriod','切换统计周期',async()=>usageResult(await call(window.tunnel.usagePeriod,Number($('usagePeriod').value)),'统计周期已更新。'));
bind('speedTest','测量 API 延迟',async()=>{const u=await call(window.tunnel.speedTest);renderUsage(u);return 'API 往返延迟 '+u.latencyMs+' ms（未生成模型）。'});
window.tunnel.onUsage(renderUsage);window.tunnel.showUsage(()=>{$('usagePanel').open=true;$('usagePanel').scrollIntoView({block:'nearest'});});
window.tunnel.onState(s=>{render(s);if(!toggleOp&&s.state==='error')feedback('error','连接异常',s.reason);if(!toggleOp&&s.state==='reconnecting')feedback('info','正在自动重连',s.reason);if(!toggleOp&&s.state==='connected')feedback('success','已连接',s.reason)});
window.tunnel.onTrayAction(id=>{if(id==='disconnect'){void toggleConnection(true);return}if(['speedTest','usageRefresh','usageLogin','usageLogout'].includes(id)){$('usagePanel').open=true;$('usagePanel').scrollIntoView({block:'nearest'})}const el=$(id);if(el&&!el.disabled)el.click();else feedback('info','操作暂不可用','请检查当前连接状态。')});
init().then(()=>refreshEnv());
