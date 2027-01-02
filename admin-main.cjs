'use strict';
const {app,BrowserWindow,Menu,ipcMain,clipboard,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {atomic,readJSON,validate}=require('./core.cjs');
const {issue,bootstrapCommand}=require('./onboarding.cjs');
const testArg=process.argv.indexOf('--admin-smoke');
const smoke=testArg!==-1&&(!app.isPackaged||process.env.ATS_ISOLATED_SMOKE==='1');
const legacy=path.join(app.getPath('appData'),'api-tunnel-switch');
if(testArg!==-1){
 if(!smoke||!process.argv[testArg+1]||!path.isAbsolute(process.argv[testArg+1])){app.exit(1);process.exit(1)}
 const d=fs.realpathSync(process.argv[testArg+1]),rel=path.relative(fs.realpathSync(os.tmpdir()),d);
 if(!/^ats-admin-[A-Za-z0-9]+$/.test(rel)||!fs.existsSync(path.join(d,'smoke.json'))){app.exit(1);process.exit(1)}
 app.setPath('userData',d);
}else app.setPath('userData',path.join(app.getPath('appData'),'api-tunnel-switch-admin'));
const data=app.getPath('userData'),templateFile=path.join(data,'admin-template.json'),ledgerFile=path.join(data,'admin-devices.json');
const defaults={host:'',sshPort:22,user:'ats_tunnel',localPort:10769,remotePort:10769,basePath:'/v1',fingerprint:'',autoReconnect:true};
function safeLedger(rows){
 if(!Array.isArray(rows))return [];
 return rows.filter(r=>r&&/^ats-[a-f0-9]{32}$/.test(r.id)&&typeof r.label==='string'&&r.label.length<=64&&typeof r.register==='string'&&r.register.length<=32768&&typeof r.revoke==='string'&&r.revoke.length<=32768&&typeof r.issuedAt==='string').map(({id,label,register,revoke,issuedAt})=>({id,label,register,revoke,issuedAt})).slice(0,500)
}
function migrate(){if(smoke)return;
 // Only copy the old administrator's non-secret template and public-key ledger; never read client credentials/configuration.
 if(!fs.existsSync(templateFile)){const old=readJSON(path.join(legacy,'admin-template.json'));if(old)atomic(templateFile,JSON.stringify(validate(old)))}
 if(!fs.existsSync(ledgerFile)){const old=readJSON(path.join(legacy,'admin-devices.json'));if(old)atomic(ledgerFile,JSON.stringify(safeLedger(old)))}
}
let win,issuing=false,migrationWarning='';
function handle(name,fn){ipcMain.handle(name,async(event,...args)=>{if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)return {ok:false,error:'无效操作'};try{return {ok:true,data:await fn(...args)}}catch(e){return {ok:false,error:e.message}}})}
if(!app.requestSingleInstanceLock())app.quit();else app.whenReady().then(async()=>{
 fs.mkdirSync(data,{recursive:true,mode:0o700});try{migrate()}catch{migrationWarning='旧管理模板无法自动迁移，请重新填写服务器参数，旧文件未修改。'}
 Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'文件',submenu:[{label:'退出',click:()=>app.quit()}]},{label:'编辑',submenu:[{label:'复制',role:'copy'},{label:'粘贴',role:'paste'},{label:'全选',role:'selectAll'}]}]));
 win=new BrowserWindow({width:650,height:820,minWidth:490,minHeight:570,show:false,title:'隧帆 · TunnelSail 管理端',backgroundColor:'#f4f6fa',webPreferences:{preload:path.join(__dirname,'admin-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
 handle('admin-read',()=>({config:{...defaults,...(readJSON(templateFile)||{})},saved:fs.existsSync(templateFile),warning:migrationWarning,rows:safeLedger(readJSON(ledgerFile))}));
 handle('admin-save',c=>{const v=validate(c);atomic(templateFile,JSON.stringify(v));return true});
 handle('admin-bootstrap',(u,p)=>bootstrapCommand(u,p));
 handle('admin-ledger',()=>safeLedger(readJSON(ledgerFile)));
 handle('admin-copy',text=>{if(typeof text!=='string'||!text||text.length>32768)throw Error('没有可复制的内容');clipboard.writeText(text);return true});
 handle('admin-issue',async(c,label,key)=>{if(issuing)throw Error('正在生成，请稍候');issuing=true;try{
  const v=validate(c);if(!fs.existsSync(templateFile)||!require('node:util').isDeepStrictEqual(v,validate(readJSON(templateFile))))throw Error('请先保存当前服务器模板');if(typeof label!=='string'||!label.trim())throw Error('请填写设备名称');
  const dst=smoke?{canceled:false,filePath:path.join(data,'synthetic.ats')}:await dialog.showSaveDialog(win,{title:'保存独立加密连接包',defaultPath:'device-connection.ats',filters:[{name:'隧帆连接包',extensions:['ats']}]});
  if(dst.canceled||!dst.filePath)return {saved:false};if(fs.existsSync(dst.filePath))throw Error('文件已存在，请选择新文件名');
  const i=await issue(v,label,key);fs.writeFileSync(dst.filePath,i.encrypted,{mode:0o600,flag:'wx'});
  const {passphrase,id,label:deviceLabel,register,revoke}=i;
  const ledger=safeLedger(readJSON(ledgerFile));ledger.unshift({id,label:deviceLabel,register,revoke,issuedAt:new Date().toISOString()});let warning='';try{atomic(ledgerFile,JSON.stringify(ledger.slice(0,500)))}catch{warning='连接包已保存，但设备列表写入失败；请保留登记和撤销脚本。'}
  return {saved:true,passphrase,id,label:deviceLabel,register,revoke,warning}
 }finally{issuing=false}});
 app.on('second-instance',()=>{if(win&&!win.isDestroyed()){win.show();win.focus()}});
 app.on('activate',()=>{if(win&&!win.isDestroyed())win.show()});
 await win.loadFile('admin.html');
 if(smoke){const a=require('node:assert/strict'),f=readJSON(path.join(data,'smoke.json'));if(f.config.host!=='127.0.0.1')throw Error('synthetic fixtures only');
  const run=js=>win.webContents.executeJavaScript(js), wait=async(fn)=>{for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('admin UI wait timeout')};
  await wait(()=>run('document.body.dataset.ready==="true"'));
  await run('(()=>{const cfg='+JSON.stringify(f.config)+';for(const [k,v] of Object.entries(cfg)){const e=document.getElementById(k);if(e)e.value=v}document.getElementById("saveTemplate").click()})()');
  await wait(()=>run('document.getElementById("feedback").dataset.kind==="success"'));
  await run('document.getElementById("deviceName").value="Synthetic device";document.getElementById("issueProfile").click()');
  await wait(()=>fs.existsSync(path.join(data,'synthetic.ats'))&&run('!document.getElementById("issuedResult").hidden'));
  a.equal(safeLedger(readJSON(ledgerFile)).length,1);const pass=await run('document.getElementById("issuedPass").value');const p=require('./onboarding.cjs').openBundle(fs.readFileSync(path.join(data,'synthetic.ats'),'utf8'),pass);a.equal(p.config.host,'127.0.0.1');a(!Object.hasOwn(p.config,'model'));a(!p.apiKey);a(await run('document.querySelector("#toggle")===null'));atomic(path.join(data,'admin-result.json'),JSON.stringify({ok:true,template:true,package:true,ledger:true,separate:true}));app.quit()
 }else win.show();
}).catch(e=>{if(smoke)atomic(path.join(data,'admin-result.json'),JSON.stringify({ok:false,error:e.message}));app.exit(1)});
app.on('window-all-closed',()=>app.quit());
