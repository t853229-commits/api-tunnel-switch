'use strict';
const {app,BrowserWindow,Tray,Menu,nativeImage,ipcMain,safeStorage,clipboard}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {fork}=require('node:child_process');
const {atomic,readJSON,validate,assertKey,deviceKey,verifyHost,assertFree,apiProbe,ConfigTxn}=require('./core.cjs');
const {Controller}=require('./controller.cjs');
const arg=process.argv.indexOf('--auth-helper');
const testArg=process.argv.indexOf('--isolated-test');const testMode=testArg!==-1&&(!app.isPackaged||process.env.ATS_ISOLATED_SMOKE==='1');const recoverSmoke=testMode&&process.argv.includes('--recover-smoke');const smokeMode=testMode&&(process.argv.includes('--smoke-test')||recoverSmoke);
if(testArg!==-1){const d=process.argv[testArg+1];if(!testMode||!d||!path.isAbsolute(d)){app.exit(1);process.exit(1)}const real=fs.realpathSync(d),temp=fs.realpathSync(os.tmpdir());const rel=path.relative(temp,real);if(!/^ats-ui-[a-zA-Z0-9]+$/.test(rel)||!fs.existsSync(path.join(real,'smoke.json'))){app.exit(1);process.exit(1)}app.setPath('userData',real)}
const data=app.getPath('userData'),cfgFile=path.join(data,'settings.json'),secretFile=path.join(data,'api-key.enc'),journal=path.join(data,'restore.json'),marker=path.join(data,'active.json'),keys=path.join(data,'device');
const codexFile=path.join(testMode?path.join(data,'fake-codex'):process.env.CODEX_HOME||path.join(app.getPath('home'),'.codex'),'config.toml');
const {protect,unprotect}=require('./secrets.cjs');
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
  process.stdout.write(key+'\n',()=>app.exit(0));
 }catch(e){if(testMode)fs.writeFileSync(path.join(data,'helper-error.txt'),e.message);app.exit(1)}}).catch(()=>app.exit(1));
}else if(!app.requestSingleInstanceLock()){app.quit()}else{
 let win,tray,controller,quitting=false;
 const defaults={host:'',sshPort:22,user:'',localPort:10769,remotePort:10769,basePath:'/v1',fingerprint:'',model:'',autoReconnect:true};
 function settings(){return {...defaults,...(readJSON(cfgFile)||{})}}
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
 function update(s){if(s.state==='connected'){atomic(marker,JSON.stringify({pid:process.pid}));}else unmark();if(win&&!win.isDestroyed())win.webContents.send('state',s);if(tray){tray.setImage(makeIcon(s.state));tray.setToolTip('通道开关 · '+labels[s.state]);tray.setContextMenu(Menu.buildFromTemplate([{label:labels[s.state],enabled:false},{label:'打开面板',click:show},{type:'separator'},{label:'连接',enabled:!s.desired,click:()=>{void connect().catch(e=>controller.update('error',e.message))}},{label:'断开并恢复 Codex',enabled:s.desired||s.state==='error',click:()=>{void controller.disconnect()}},{type:'separator'},{label:'退出',click:()=>app.quit()}]))}}
 function show(){if(win&&!win.isDestroyed()){win.show();win.focus()}}
 async function connect(){const c=validate(settings());return controller.connect(c,getKey())}
 function check(event){if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('invalid renderer')}
 function handle(name,fn){ipcMain.handle(name,async(event,...args)=>{check(event);try{return {ok:true,data:await fn(...args)}}catch(e){return {ok:false,error:e.message}}})}
 app.whenReady().then(()=>{
  fs.mkdirSync(data,{recursive:true,mode:0o700});unmark();
  const txn=new ConfigTxn(codexFile,journal,enc,dec);
  controller=new Controller({txn,helper:authHelper(),prepare:async c=>{await assertFree(c.localPort);const k=await deviceKey(keys);const known=await verifyHost(c,keys);return {key:k.key,known}},spawnGuard:guardedSpawn,probe:apiProbe});
  if(!smokeMode){tray=new Tray(makeIcon('disconnected'));tray.on('click',show);tray.on('double-click',show);}
  win=new BrowserWindow({width:570,height:660,minWidth:480,minHeight:540,show:false,title:'通道开关',backgroundColor:'#f5f7fa',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  win.on('close',e=>{if(!quitting){e.preventDefault();win.hide()}});
  controller.on('state',update);
  handle('read',()=>({config:settings(),hasKey:fs.existsSync(secretFile),publicKey:fs.existsSync(path.join(keys,'id_ed25519.pub'))?fs.readFileSync(path.join(keys,'id_ed25519.pub'),'utf8').trim():'',status:controller.status(),isolated:testArg!==-1}));
  handle('save',(dataIn,apiKey)=>{if(controller.desired||controller.pending)throw Error('请先断开再修改设置');const c=validate(dataIn);if(apiKey){assertKey(apiKey);atomic(secretFile,enc(apiKey))}atomic(cfgFile,JSON.stringify(c));return {hasKey:fs.existsSync(secretFile)}});
  handle('key',async()=>{const k=await deviceKey(keys);return k.publicKey});
  handle('copy',()=>{const p=path.join(keys,'id_ed25519.pub');if(!fs.existsSync(p))throw Error('请先生成公钥');clipboard.writeText(fs.readFileSync(p,'utf8').trim());return true});
  handle('connect',async()=>{await connect();return controller.status()});
  handle('disconnect',async()=>{await controller.disconnect();return controller.status()});
  handle('quit',()=>{app.quit();return true});
  controller.recover();update(controller.status());
  if(recoverSmoke){void (async()=>{const assert=require('node:assert/strict');assert.equal(controller.state,'disconnected');assert.equal(fs.readFileSync(codexFile,'utf8'),'# isolated fixture\nmodel="original"\nmodel_provider="openai"\n');assert(!fs.existsSync(journal));assert(!fs.existsSync(marker));await assertFree(JSON.parse(fs.readFileSync(path.join(data,'smoke.json'))).config.localPort);atomic(path.join(data,'recovery-result.json'),JSON.stringify({ok:true,restored:true,portReleased:true}));app.quit()})().catch(e=>{atomic(path.join(data,'recovery-result.json'),JSON.stringify({ok:false,error:e.message}));app.quit()});}else if(smokeMode){void win.loadFile('index.html').then(()=>smokeTest(win,controller,makeIcon,authHelper)).catch(async e=>{atomic(path.join(data,'smoke-result.json'),JSON.stringify({ok:false,error:e.message}));await controller.disconnect();app.quit()});}else{win.loadFile('index.html');win.once('ready-to-show',()=>win.show());}
  app.on('second-instance',show);app.on('activate',show);
  app.on('before-quit',e=>{if(quitting)return;e.preventDefault();quitting=true;void controller.disconnect().finally(()=>{unmark();tray?.destroy();app.quit()})});
 }).catch(()=>app.exit(1));
}

async function smokeTest(win,controller,makeIcon,authHelper){
 const assert=require('node:assert/strict');const {spawn}=require('node:child_process');const {assertFree}=require('./core.cjs');
 const f=JSON.parse(fs.readFileSync(path.join(data,'smoke.json'),'utf8'));if(f.config.host!=='127.0.0.1'||f.key!=='mock-api-key-123')throw Error('only synthetic localhost fixtures allowed');
 const initial=Buffer.from('# isolated fixture\nmodel="original"\nmodel_provider="openai"\n');
 atomic(codexFile,initial);
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const wait=async(predicate,timeout=20000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await predicate())return;await sleep(100)}throw Error('UI state wait timed out: '+controller.state+' '+controller.reason)};
 const run=js=>win.webContents.executeJavaScript(js);
 await wait(()=>run('document.getElementById("settings").open===true'));
 await run('(()=>{const cfg='+JSON.stringify(f.config)+';for(const [k,v] of Object.entries(cfg)){const el=document.getElementById(k);if(el){if(el.type==="checkbox")el.checked=!!v;else el.value=v}}document.getElementById("apiKey").value='+JSON.stringify(f.key)+';document.getElementById("save").click()})()');
 await wait(()=>fs.existsSync(cfgFile)&&fs.existsSync(secretFile));
 await run('document.getElementById("toggle").click()');await wait(()=>controller.state==='connected');
 assert(!makeIcon('connected').isEmpty());assert(fs.existsSync(journal));assert(!fs.readFileSync(codexFile,'utf8').includes(f.key));
 const h=authHelper();const auth=await new Promise((resolve,reject)=>{const c=spawn(h.command,h.args,{windowsHide:true,stdio:['ignore','pipe','ignore']});let s='';const t=setTimeout(()=>{c.kill();reject(Error('auth helper timeout'))},18000);c.stdout.on('data',b=>s+=b.toString());c.once('error',reject);c.on('close',code=>{clearTimeout(t);code===0?resolve(s.trim()):reject(Error('auth helper failed '+code))})});assert.equal(auth,f.key);
 await wait(()=>run('document.getElementById("status").textContent==="已连接"'));
 await sleep(800);const img=await win.capturePage();fs.writeFileSync(path.join(data,'connected.png'),img.toPNG());
 // Signal the harness to run its isolated Codex check if requested.
 atomic(path.join(data,'smoke-ready.json'),JSON.stringify({config:codexFile,desktop:true,keyHelper:true}));
 if(f.pauseForCodex)await wait(()=>fs.existsSync(path.join(data,'codex-check-done')),40000);
 await run('document.getElementById("toggle").click()');await wait(()=>controller.state==='disconnected');
 assert.deepEqual(fs.readFileSync(codexFile),initial);assert(!fs.existsSync(journal));await assertFree(f.config.localPort);
 atomic(path.join(data,'smoke-result.json'),JSON.stringify({ok:true,restored:true,portReleased:true,icon:true,helper:true}));
 app.quit();
}