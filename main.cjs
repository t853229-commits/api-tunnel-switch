'use strict';
const {app,BrowserWindow,Tray,Menu,nativeImage,ipcMain,safeStorage,clipboard,dialog,shell}=require('electron');
const {issue,openBundle,installBundle,bootstrapCommand,MAX}=require('./onboarding.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {fork}=require('node:child_process');
const {atomic,readJSON,validate,assertKey,deviceKey,verifyHost,assertFree,apiProbe,apiModels,ConfigTxn}=require('./core.cjs');
const {Controller}=require('./controller.cjs');const {UsageSession}=require('./usage-session.cjs');const {usageMessage}=require('./sublane-usage.cjs');const {official,checkEnvironment}=require('./environment.cjs');const {Diagnostics,classify,safeEvent,checkSshVersion}=require('./diagnostics.cjs');
const arg=process.argv.indexOf('--auth-helper');
const testArg=process.argv.indexOf('--isolated-test');const testMode=testArg!==-1&&(!app.isPackaged||process.env.ATS_ISOLATED_SMOKE==='1');const recoverSmoke=testMode&&process.argv.includes('--recover-smoke');const smokeMode=testMode&&(process.argv.includes('--smoke-test')||recoverSmoke);
if(testArg!==-1){const d=process.argv[testArg+1];if(!testMode||!d||!path.isAbsolute(d)){app.exit(1);process.exit(1)}const real=fs.realpathSync(d),temp=fs.realpathSync(os.tmpdir());const rel=path.relative(temp,real);if(!/^ats-ui-[a-zA-Z0-9]+$/.test(rel)||!fs.existsSync(path.join(real,'smoke.json'))){app.exit(1);process.exit(1)}app.setPath('userData',real)}
const data=app.getPath('userData'),cfgFile=path.join(data,'settings.json'),secretFile=path.join(data,'api-key.enc'),journal=path.join(data,'restore.json'),marker=path.join(data,'active.json'),keys=path.join(data,'device');
const codexFile=path.join(testMode?path.join(data,'fake-codex'):process.env.CODEX_HOME||path.join(app.getPath('home'),'.codex'),'config.toml');
const {protect,unprotect}=require('./secrets.cjs');const authDiag=path.join(data,'auth-diagnostic.json');const diag=new Diagnostics(path.join(data,'diagnostic-events.json'));
function enc(s){return protect(s,safeStorage)}
function dec(s){return unprotect(s,safeStorage)}
function getKey(){return assertKey(dec(fs.readFileSync(secretFile,'utf8')))}
function unmark(){try{fs.unlinkSync(marker)}catch(e){if(e.code!=='ENOENT')throw e}}
if(arg!==-1){
 app.whenReady().then(async()=>{try{
  const m=readJSON(marker);if(!m||!Number.isInteger(m.pid)||!fs.existsSync(journal))throw Error('not active');
  process.kill(m.pid,0);
  const s=readJSON(cfgFile);if(!s)throw Error('no config');
  const key=getKey();
  // Only provide this device's configured API key while the running tunnel is available.
  validate(s);
  try{atomic(authDiag,JSON.stringify(safeEvent('auth_helper','ok')))}catch{};process.stdout.write(key+'\n',()=>app.exit(0));
 }catch(e){try{atomic(authDiag,JSON.stringify(safeEvent('auth_helper',classify(e))))}catch{};if(testMode)fs.writeFileSync(path.join(data,'helper-error.txt'),e.message);app.exit(1)}}).catch(e=>{diag.failure('app',e);app.exit(1)});
}else if(!app.requestSingleInstanceLock()){app.quit()}else{
 let win,tray,controller,usage,quitting=false,latencyMs=null,handshakeMs=null,wasConnected=false,selectedProfile=null,issued=null,rotationPending=false;
 const defaults={host:'',sshPort:22,user:'',localPort:10769,remotePort:10769,basePath:'/v1',fingerprint:'',autoReconnect:true};
 function settings(){const {model:legacyModel,...saved}=readJSON(cfgFile)||{};return {...defaults,...saved}}
 function guardedSpawn(config,{key,known}){
  const child=fork(path.join(__dirname,'guard.cjs'),[],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  let running=true,listener=()=>{},resolveReady,rejectReady,settled=false;
  const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject});
  const timer=setTimeout(()=>{if(!settled){settled=true;rejectReady(Error('SSH 连接或转发未就绪'));try{child.send({type:'stop'})}catch{}}},18000);
  function fail(reason){if(!settled){settled=true;clearTimeout(timer);const reasons={auth:'SSH 公钥认证失败，请确认公钥已登记',host:'SSH 主机指纹校验失败',port:'本地端口已被占用',tool:'SSH 工具不可用'};rejectReady(Error(reasons[reason]||'SSH 网络连接或转发暂不可用'))}}
  child.on('message',m=>{if(m.type==='ready'&&!settled){settled=true;clearTimeout(timer);resolveReady()}else if(m.type==='error'||m.type==='closed')fail(m.reason)});
  child.on('error',fail);child.on('exit',()=>{running=false;fail();listener()});child.send({type:'start',config,key,known});
  return {ready,alive:()=>running,onLost:f=>listener=f,stop:()=>new Promise(resolve=>{if(!running)return resolve();const t=setTimeout(()=>{try{child.kill()}catch{}resolve()},3000);child.once('exit',()=>{clearTimeout(t);resolve()});try{child.send({type:'stop'})}catch{try{child.kill()}catch{}clearTimeout(t);resolve()}})};
 }
 function authHelper(){const args=[...(app.isPackaged?[]:[app.getAppPath()]),...(testMode?['--isolated-test',data]:[]),'--auth-helper'];return {command:process.execPath,args}}
 function makeIcon(state){const status={connected:[40,200,151],connecting:[230,175,69],reconnecting:[230,175,69],error:[228,110,110],disconnected:[146,161,178]}[state]||[146,161,178];const b=Buffer.alloc(32*32*4);function px(x,y,rgb){if(x<0||y<0||x>=32||y>=32)return;const i=(y*32+x)*4;b[i]=rgb[2];b[i+1]=rgb[1];b[i+2]=rgb[0];b[i+3]=255}for(let y=2;y<30;y++)for(let x=2;x<30;x++){const dx=Math.max(0,7-x,x-24),dy=Math.max(0,7-y,y-24);if(dx*dx+dy*dy<=25)px(x,y,[39,52,74])}for(let x=8;x<=24;x++){px(x,15,[255,255,255]);px(x,16,[255,255,255])}for(let a=0;a<5;a++){for(let z=0;z<2;z++){px(8+a,15-a+z,[255,255,255]);px(8+a,16+a+z,[255,255,255]);px(24-a,15-a+z,[255,255,255]);px(24-a,16+a+z,[255,255,255])}}for(let y=18;y<32;y++)for(let x=18;x<32;x++){const d=(x-25)**2+(y-25)**2;if(d<=36)px(x,y,d>25?[255,255,255]:status)}return nativeImage.createFromBitmap(b,{width:32,height:32,scaleFactor:1})}
 const labels={connected:'已连接',connecting:'连接中',reconnecting:'自动重连中',error:'需要检查',disconnected:'未连接'};
 function usageStatus(){return {...(usage?.status()||{state:'disconnected',message:'请先连接通道',period:1,snapshot:null,logged:false}),latencyMs,handshakeMs}}
 function sendUsage(){if(win&&!win.isDestroyed())win.webContents.send('usage-state',usageStatus());if(controller)updateTray(controller.status())}
 function numberLabel(n){return Number.isSafeInteger(n)?n.toLocaleString('zh-CN'):'未知'}
 function costLabel(s){return !s||s.estimateUsd===null?'未知':(s.costStatus==='partial'?'部分 ':'')+'$'+s.estimateUsd.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6})}
 async function speedTest(){if(controller.state!=='connected')throw Error('请先连接通道');await measuredProbe(controller.config,getKey());return usageStatus()}
 async function measuredProbe(c,k){const start=performance.now();try{const v=await trace('api',async()=>apiProbe(c,k));latencyMs=Math.round(performance.now()-start);sendUsage();return v}catch(e){latencyMs=null;sendUsage();throw e}}
 function trayAction(id){show();if(win&&!win.isDestroyed())win.webContents.send('tray-action',id)}
 function updateTray(s){if(!tray)return;const u=usageStatus(),a=u.snapshot;tray.setImage(makeIcon(s.state));tray.setToolTip('通道开关 · '+labels[s.state]+(u.latencyMs===null?'':' · API '+u.latencyMs+' ms'));const period=(u.period===1?'今日':('近 '+u.period+' 天'))+(a?' ('+a.timeZone+')':'');const summary=a?(u.state==='ready'?'':'上次 ')+period+' · 当前 Key 输入 '+numberLabel(a.inputTokens)+' / 输出 '+numberLabel(a.outputTokens)+' Token':'本人用量 · '+(u.logged?'已登录 · '+(u.state==='error'?'统计失败':'等待刷新'):(u.state==='opening'?'登录中':'未登录'));tray.setContextMenu(Menu.buildFromTemplate([{label:labels[s.state],enabled:false},{label:'打开面板',click:show},{type:'separator'},{label:'连接',enabled:!s.desired,click:()=>trayAction('toggle')},{label:'断开并恢复 Codex',enabled:s.desired||s.state==='error',click:()=>trayAction('disconnect')},{type:'separator'},{label:'API 延迟：'+(u.latencyMs===null?'未知':u.latencyMs+' ms'),enabled:false},{label:'测量 API 延迟',enabled:s.state==='connected',click:()=>trayAction('speedTest')},{label:summary,enabled:false},{label:'参考费用：'+costLabel(a),enabled:false},{label:u.logged?'刷新本人用量':'登录本人用量',enabled:s.state==='connected',click:()=>trayAction(u.logged?'usageRefresh':'usageLogin')},{label:'查看用量详情',click:()=>{show();win?.webContents.send('show-usage')}},{label:'退出用量登录',enabled:u.logged,click:()=>trayAction('usageLogout')},{type:'separator'},{label:'导出诊断报告',click:()=>trayAction('diagnostic')},{label:'退出',click:()=>app.quit()}]))}
 function update(s){
  diag.record('state',s.state,s);if(s.state==='error'||s.state==='reconnecting')diag.failure('state',s.reason);
  if(s.state==='connected'){atomic(marker,JSON.stringify({pid:process.pid}));if(!wasConnected){wasConnected=true;usage?.connectedState()}}
  else{unmark();if(wasConnected){wasConnected=false;latencyMs=null;handshakeMs=null;usage?.reset(true)}}
  if(win&&!win.isDestroyed())win.webContents.send('state',s);updateTray(s);
 }

 function show(){if(win&&!win.isDestroyed()){win.show();win.focus()}}
 async function trace(stage,fn){diag.record(stage,'start');try{const v=await fn();diag.record(stage,'ok');return v}catch(e){diag.failure(stage,e);throw e}}
 async function connect(){if(rotationPending)throw Error('正在更换 API Key，请稍候');const c=await trace('settings',()=>validate(settings()));const k=await trace('credential',()=>getKey());return controller.connect(c,k)}
 async function exportDiagnostics(){const flags={configSaved:fs.existsSync(cfgFile),apiKeyStored:fs.existsSync(secretFile),deviceKeyPresent:fs.existsSync(path.join(keys,'id_ed25519.pub')),restorePending:fs.existsSync(journal),keyEncryptionAvailable:process.platform==='win32'||safeStorage.isEncryptionAvailable()};let helperEvent;try{helperEvent=readJSON(authDiag)}catch{};const report=diag.report({version:app.getVersion(),flags,status:controller.status(),helperEvent,sshVersion:checkSshVersion(),codexVersion:checkEnvironment().codex.version});let file;if(smokeMode){file=path.join(data,'diagnostic-export.json')}else{const result=await dialog.showSaveDialog(win,{title:'导出脱敏诊断报告',defaultPath:'通道开关诊断-'+new Date().toISOString().slice(0,10)+'.json',filters:[{name:'诊断报告',extensions:['json']}]});if(result.canceled||!result.filePath)return {saved:false};file=result.filePath}atomic(file,JSON.stringify(report,null,2));diag.record('export','ok');return {saved:true}}
 function check(event){if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('invalid renderer')}
 function handle(name,fn){ipcMain.handle(name,async(event,...args)=>{check(event);try{return {ok:true,data:await fn(...args)}}catch(e){diag.failure(name==='rotate-key'?'credential':name==='save'?'settings':name==='key'?'device_key':name==='connect'?'credential':name==='export'?'export':'app',e);return {ok:false,error:e.message}}})}
 app.whenReady().then(()=>{
  fs.mkdirSync(data,{recursive:true,mode:0o700});diag.record('app','start');unmark();
  const originalTxn=new ConfigTxn(codexFile,journal,enc,dec);
  const txn={activate:(...args)=>{diag.record('codex','start');try{const r=originalTxn.activate(...args);diag.record('codex','ok');return r}catch(e){diag.failure('codex',e);throw e}},restore:()=>{try{const r=originalTxn.restore();diag.record('restore',r==='none'?'not_needed':r==='already-restored'?'already_restored':r);return r}catch(e){diag.failure('restore',e);throw e}}};
  controller=new Controller({txn,helper:authHelper(),prepare:async c=>{await trace('port',()=>assertFree(c.localPort));const k=await trace('device_key',()=>deviceKey(keys));const known=await trace('host_key',()=>verifyHost(c,keys));return {key:k.key,known}},spawnGuard:(...args)=>{diag.record('ssh','start');const started=performance.now();try{const g=guardedSpawn(...args);g.ready=g.ready.then(()=>{handshakeMs=Math.round(performance.now()-started);diag.record('ssh','ok');sendUsage()},e=>{diag.failure('ssh',e);throw e});return g}catch(e){diag.failure('ssh',e);throw e}},probe:measuredProbe});
  if(!smokeMode){tray=new Tray(makeIcon('disconnected'));tray.on('click',show);tray.on('double-click',show);}
  const menu=[{label:'文件',submenu:[{label:'显示主界面',click:show},{type:'separator'},{label:'安全退出',click:()=>app.quit()}]},{label:'编辑',submenu:[{label:'撤销',role:'undo'},{label:'重做',role:'redo'},{type:'separator'},{label:'剪切',role:'cut'},{label:'复制',role:'copy'},{label:'粘贴',role:'paste'},{label:'全选',role:'selectAll'}]},{label:'窗口',submenu:[{label:'最小化',role:'minimize'},{label:'关闭窗口（仍驻留托盘）',click:()=>win?.hide()}]}];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
  win=new BrowserWindow({width:570,height:660,minWidth:480,minHeight:540,show:false,title:'通道开关',backgroundColor:'#f5f7fa',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  win.on('close',e=>{if(!quitting){e.preventDefault();win.hide()}});
  usage=new UsageSession({connected:()=>controller.state==='connected',port:()=>controller.config.localPort,key:getKey,parent:()=>win,hidden:smokeMode});usage.on('state',u=>{diag.record('usage',u.state==='error'?'failed':u.logged?'ok':u.state==='opening'?'start':'not_needed');sendUsage()});controller.on('state',update);
  handle('read',()=>({config:settings(),hasKey:fs.existsSync(secretFile),publicKey:fs.existsSync(path.join(keys,'id_ed25519.pub'))?fs.readFileSync(path.join(keys,'id_ed25519.pub'),'utf8').trim():'',status:controller.status(),usage:usageStatus(),isolated:testArg!==-1}));
  handle('save',(dataIn,apiKey)=>{if(rotationPending)throw Error('正在更换 API Key，请稍候');if(controller.desired||controller.pending)throw Error('请先断开再修改设置');const c=validate(dataIn);if(apiKey){assertKey(apiKey);atomic(secretFile,enc(apiKey))}atomic(cfgFile,JSON.stringify(c));return {hasKey:fs.existsSync(secretFile)}});
  const adminFile=path.join(data,'admin-template.json'),adminLedger=path.join(data,'admin-devices.json');
  handle('admin-template',()=>readJSON(adminFile));
  handle('save-admin-template',c=>{const v=validate(c);atomic(adminFile,JSON.stringify(v));return true});
  handle('bootstrap-command',(user,port)=>bootstrapCommand(user,port));
  handle('admin-ledger',()=>readJSON(adminLedger)||[]);
  handle('copy-text',text=>{if(typeof text!=='string'||text.length>32768)throw Error('复制内容无效');clipboard.writeText(text);return true});
  handle('choose-profile',async()=>{selectedProfile=null;if(smokeMode&&process.env.ATS_PROFILE_SMOKE==='1'){selectedProfile=fs.readFileSync(path.join(data,'synthetic.ats'),'utf8');return {selected:true}}const r=await dialog.showOpenDialog(win,{title:'选择管理员发放的加密连接包',properties:['openFile'],filters:[{name:'通道连接包',extensions:['ats']}]});if(r.canceled||r.filePaths.length!==1)return {selected:false};const f=r.filePaths[0];const st=fs.statSync(f);if(!st.isFile()||st.size>MAX)throw Error('配置包大小异常');selectedProfile=fs.readFileSync(f,'utf8');return {selected:true}});
  handle('import-profile',async pass=>{if(rotationPending||controller.desired||controller.pending||fs.existsSync(journal))throw Error('请先断开并恢复 Codex');if(!selectedProfile)throw Error('请先选择连接包');const p=openBundle(selectedProfile,pass);const summary='设备：'+p.label+'\\n服务器：'+p.config.host+':'+p.config.sshPort+'\\n仅转发至服务器本机 '+p.config.remotePort+' 端口。请确认此文件由可信管理员发放。';
    const r=smokeMode&&process.env.ATS_PROFILE_SMOKE==='1'&&p.config.host==='127.0.0.1'?{response:1}:await dialog.showMessageBox(win,{type:'question',buttons:['取消','确认导入'],defaultId:0,cancelId:0,title:'确认设备连接包',message:'导入专属连接配置？',detail:summary});if(r.response!==1)return {imported:false};const result=installBundle(p,{keys,cfgFile,secretFile,enc});selectedProfile=null;return {imported:true,...result}});
  handle('issue-profile',async(c,name,apiKey)=>{issued=null;if(controller.desired||controller.pending)throw Error('请先断开再管理设备');const r=await dialog.showSaveDialog(win,{title:'保存新设备加密连接包',defaultPath:'device-connection.ats',filters:[{name:'通道连接包',extensions:['ats']}]});if(r.canceled||!r.filePath)return {saved:false};if(fs.existsSync(r.filePath))throw Error('为防止误覆盖，请选择新的文件名');issued=await issue(c,name,apiKey);fs.writeFileSync(r.filePath,issued.encrypted,{mode:0o600,flag:'wx'});const {passphrase,id,label,register,revoke}=issued;issued=null;const ledger=readJSON(adminLedger)||[];ledger.unshift({id,label,register,revoke,issuedAt:new Date().toISOString()});atomic(adminLedger,JSON.stringify(ledger.slice(0,500)));return {saved:true,passphrase,id,label,register,revoke}});
  handle('key',async()=>{const k=await deviceKey(keys);return k.publicKey});
  handle('copy',()=>{const p=path.join(keys,'id_ed25519.pub');if(!fs.existsSync(p))throw Error('请先生成公钥');clipboard.writeText(fs.readFileSync(p,'utf8').trim());return true});
  handle('connect',async()=>{await connect();return controller.status()});
  handle('disconnect',async()=>{await controller.disconnect();return controller.status()});
  handle('rotate-key',async key=>{assertKey(key);if(rotationPending)throw Error('正在更换 API Key，请稍候');if(controller.pending||['connecting','reconnecting'].includes(controller.state))throw Error('连接中，请等待状态稳定');rotationPending=true;try{if(controller.state==='connected'){await controller.rotateKey(key,k=>atomic(secretFile,enc(k)),apiProbe);usage.keyChanged();return {hasKey:true,verified:true};}if(controller.desired||fs.existsSync(journal))throw Error('请先恢复 Codex 配置');atomic(secretFile,enc(key));usage.keyChanged();return {hasKey:true,verified:false};}finally{rotationPending=false}});
  handle('environment',()=>checkEnvironment());
  handle('install-guide',async kind=>{if(kind==='codex')await shell.openExternal(official.codex);else if(kind==='ssh')await shell.openExternal(process.platform==='win32'?official.sshWindows:official.sshMac);else throw Error('invalid component');return true});
  handle('usage-login',async()=>{try{await usage.open()}catch(e){usage.update('error',usageMessage(e))}return usageStatus()});handle('usage-refresh',async()=>{try{await usage.refresh()}catch(e){usage.update('error',usageMessage(e))}return usageStatus()});handle('usage-period',async d=>{await usage.setPeriod(d);return usageStatus()});handle('usage-logout',()=>{usage.reset(false);return usageStatus()});handle('speed-test',speedTest);
  handle('export',exportDiagnostics);
  handle('quit',()=>{app.quit();return true});
  controller.recover();update(controller.status());
  if(recoverSmoke){void (async()=>{const assert=require('node:assert/strict');assert.equal(controller.state,'disconnected');assert.equal(fs.readFileSync(codexFile,'utf8'),'# isolated fixture\nmodel="original"\nmodel_provider="openai"\n');assert(!fs.existsSync(journal));assert(!fs.existsSync(marker));await assertFree(JSON.parse(fs.readFileSync(path.join(data,'smoke.json'))).config.localPort);atomic(path.join(data,'recovery-result.json'),JSON.stringify({ok:true,restored:true,portReleased:true}));app.quit()})().catch(e=>{atomic(path.join(data,'recovery-result.json'),JSON.stringify({ok:false,error:e.message}));app.quit()});}else if(smokeMode){void win.loadFile('index.html').then(()=>smokeTest(win,controller,makeIcon,authHelper)).catch(async e=>{atomic(path.join(data,'smoke-result.json'),JSON.stringify({ok:false,error:e.message}));await controller.disconnect();app.quit()});}else{win.loadFile('index.html');win.once('ready-to-show',()=>win.show());}
  app.on('second-instance',show);app.on('activate',show);
  app.on('before-quit',e=>{if(quitting)return;e.preventDefault();quitting=true;void controller.disconnect().then(()=>{if(controller.state==='error'&&fs.existsSync(journal)){quitting=false;show();return}unmark();tray?.destroy();app.quit()}).catch(()=>{quitting=false;show()})});
 }).catch(e=>{diag.failure('app',e);app.exit(1)});
}

async function smokeTest(win,controller,makeIcon,authHelper){
 const assert=require('node:assert/strict');const {spawn}=require('node:child_process');const {assertFree}=require('./core.cjs');
 const f=JSON.parse(fs.readFileSync(path.join(data,'smoke.json'),'utf8'));if(f.config.host!=='127.0.0.1'||(f.key!=='sl_'+'A'.repeat(43)||f.newKey!=='sl_'+'B'.repeat(43)))throw Error('only synthetic localhost fixtures allowed');
 const initial=Buffer.from('# isolated fixture\nmodel="original"\nmodel_provider="openai"\n');
 atomic(codexFile,initial);
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 let smokeStage='initialization';
 const wait=async(predicate,timeout=20000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await predicate())return;await sleep(100)}let ui={};try{ui=await run('({ready:document.body.dataset.ready||null,quickHidden:document.querySelector(".quick")?.hidden,hasSettings:!!document.getElementById("settings"),toggleDisabled:document.getElementById("toggle")?.disabled,status:document.getElementById("status")?.textContent,message:document.getElementById("message")?.textContent,endpoint:document.getElementById("endpoint")?.textContent})')}catch{}throw Error('UI stage '+smokeStage+' timed out: '+controller.state+' '+JSON.stringify(ui)+' cfg='+fs.existsSync(cfgFile)+' secret='+fs.existsSync(secretFile))};
 const run=js=>win.webContents.executeJavaScript(js);
 smokeStage='renderer ready';await wait(()=>run('document.body.dataset.ready==="true"&&!document.querySelector(".quick").hidden'));
 smokeStage='visible error feedback';await run('document.getElementById("toggle").click()');await wait(()=>run('document.getElementById("feedback").dataset.kind==="error"&&document.getElementById("message").textContent.includes("配置")'));assert(await run('!document.getElementById("model")&&!document.getElementById("modelChoice")'));if(process.env.ATS_PROFILE_SMOKE==='1'){
 smokeStage='choose profile';await run('document.getElementById("chooseProfile").click()');await wait(()=>run('!document.getElementById("importForm").hidden'));
 await run('document.getElementById("profilePass").value='+JSON.stringify(f.passphrase)+';document.getElementById("importProfile").click()');
 }else{
 await run('document.getElementById("settings").open=true');
 await run('(()=>{const cfg='+JSON.stringify(f.config)+';for(const [k,v] of Object.entries(cfg)){const el=document.getElementById(k);if(el){if(el.type==="checkbox")el.checked=!!v;else el.value=v}}document.getElementById("apiKey").value='+JSON.stringify(f.key)+';document.getElementById("save").click()})()');
 }
 smokeStage='save/import state';
 await wait(async()=>fs.existsSync(cfgFile)&&fs.existsSync(secretFile)&&await run('!document.getElementById("toggle").disabled&&document.querySelector(".quick").hidden&&document.getElementById("endpoint").textContent.startsWith("127.0.0.1:")'));
 // Wait for the renderer IPC completion before clicking; a durable file alone is not a ready UI.
 smokeStage='connect';await run('document.getElementById("toggle").click()');await wait(()=>controller.state==='connected');assert.equal(require('@iarna/toml').parse(fs.readFileSync(codexFile,'utf8')).model,'original');assert(!Object.hasOwn(controller.config,'model'));assert(await run('!document.getElementById("model")&&!document.getElementById("modelChoice")'));
 assert(!makeIcon('connected').isEmpty());assert(fs.existsSync(journal));assert(!fs.readFileSync(codexFile,'utf8').includes(f.key));
 const h=authHelper();const readHelper=()=>new Promise((resolve,reject)=>{const c=spawn(h.command,h.args,{windowsHide:true,stdio:['ignore','pipe','ignore']});let s='';const t=setTimeout(()=>{c.kill();reject(Error('auth helper timeout'))},18000);c.stdout.on('data',b=>s+=b.toString());c.once('error',reject);c.on('close',code=>{clearTimeout(t);code===0?resolve(s.trim()):reject(Error('auth helper failed '+code))})});assert.equal(await readHelper(),f.key);
 smokeStage='connected badge';await wait(()=>run('document.getElementById("status").textContent==="已连接"&&document.getElementById("feedback").dataset.kind==="success"'));
 smokeStage='diagnostics';await run('document.getElementById("diagnostic").click()');await wait(()=>fs.existsSync(path.join(data,'diagnostic-export.json')));const report=fs.readFileSync(path.join(data,'diagnostic-export.json'),'utf8');assert(!report.includes(f.key)&&!report.includes(f.config.fingerprint)&&!report.includes('mock-model')&&!report.includes(f.config.user)&&!report.includes(f.config.host));assert(JSON.parse(report).events.some(x=>x.stage==='ssh'&&x.code==='ok'));await run('document.getElementById("usagePanel").open=true;document.getElementById("usageLogin").click()');smokeStage='usage';await wait(()=>run('document.getElementById("usageInput").textContent==="1,000"'),25000);assert.equal(await run('document.getElementById("usageOutput").textContent'),'300');assert(await run('document.getElementById("usageLoginStatus").textContent.includes("已登录")'));await run('document.getElementById("speedTest").click()');await wait(()=>run('document.getElementById("apiLatency").textContent.includes("ms")'));await sleep(500);smokeStage='rotate invalid key';const sameGuard=controller.guard;const sameConfig=fs.readFileSync(codexFile);await run('document.getElementById("keyPanel").open=true;document.getElementById("newApiKey").value="synthetic-invalid-key";document.getElementById("rotateKey").click()');await wait(()=>run('document.getElementById("feedback").dataset.kind==="error"&&document.getElementById("message").textContent.includes("原 Key")'));assert.equal(getKey(),f.key);assert.equal(controller.guard,sameGuard);assert.equal(await readHelper(),f.key);smokeStage='rotate valid key';await run('document.getElementById("newApiKey").value='+JSON.stringify(f.newKey)+';document.getElementById("rotateKey").click()');await wait(()=>run('document.getElementById("feedback").dataset.kind==="success"&&document.getElementById("message").textContent.includes("SSH 未断开")'));assert.equal(controller.guard,sameGuard);assert.equal(controller.state,'connected');assert.deepEqual(fs.readFileSync(codexFile),sameConfig);assert.equal(await readHelper(),f.newKey);await wait(()=>run('document.getElementById("usageInput").textContent==="2,000"&&document.getElementById("usageLoginStatus").textContent.includes("已登录")'));const img=await win.capturePage();fs.writeFileSync(path.join(data,'connected.png'),img.toPNG());
 // Signal the harness to run its isolated Codex check if requested.
 atomic(path.join(data,'smoke-ready.json'),JSON.stringify({config:codexFile,desktop:true,keyHelper:true}));
 if(f.pauseForCodex)await wait(()=>fs.existsSync(path.join(data,'codex-check-done')),40000);
 smokeStage='disconnect';await run('document.getElementById("toggle").click()');await wait(()=>controller.state==='disconnected');
 assert.deepEqual(fs.readFileSync(codexFile),initial);assert(!fs.existsSync(journal));await assertFree(f.config.localPort);await wait(()=>run('document.getElementById("usageInput").textContent==="—"'));
 atomic(path.join(data,'smoke-result.json'),JSON.stringify({ok:true,restored:true,portReleased:true,icon:true,helper:true,modelUntouched:true,feedback:true,keyRotation:true,personalUsage:true}));
 app.quit();
}