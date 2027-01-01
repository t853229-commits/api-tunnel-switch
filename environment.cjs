'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const {sshExe}=require('./core.cjs');
const {checkSshVersion}=require('./diagnostics.cjs');
const official={
 codex:'https://learn.chatgpt.com/docs/codex/cli',
 sshWindows:'https://learn.microsoft.com/windows-server/administration/openssh/openssh_install_firstuse',
 sshMac:'https://support.apple.com/guide/terminal/connect-to-servers-trmld4c92d55/mac'
};
function fileExists(f){try{return fs.statSync(f).isFile()}catch{return false}}
function codexCandidates({platform=process.platform,env=process.env,home=os.homedir()}={}){
 const dirs=(env.PATH||'').split(path.delimiter).filter(Boolean).filter(p=>path.isAbsolute(p));
 const out=[];
 if(platform==='win32'){
  const local=env.LOCALAPPDATA;
  for(const d of [...dirs,path.join(home,'.local','bin'),path.join(home,'.codex','bin'),...(local?[path.join(local,'Programs','Codex'),path.join(local,'Microsoft','WinGet','Links')]:[])])out.push(path.join(d,'codex.exe'));
  if(local){const base=path.join(local,'OpenAI','Codex','bin');try{for(const entry of fs.readdirSync(base,{withFileTypes:true}).filter(x=>x.isDirectory()).slice(0,30))out.push(path.join(base,entry.name,'codex.exe'))}catch{}}
  for(const d of dirs)out.push(path.join(d,'codex.cmd'));
 }else for(const d of [...dirs,path.join(home,'.local','bin'),'/opt/homebrew/bin','/usr/local/bin','/Applications/Codex.app/Contents/Resources'])out.push(path.join(d,'codex'));
 return [...new Set(out)];
}
function detectCodex(options={},run=(p)=>cp.spawnSync(p,['--version'],{encoding:'utf8',windowsHide:true,timeout:2500,stdio:['ignore','pipe','pipe']}),exists=fileExists){
 for(const file of codexCandidates(options)){
  if(!exists(file))continue;
  if(file.toLowerCase().endsWith('.cmd'))return {state:'detected',version:'unknown'};
  try{const r=run(file);const version=(String(r.stdout||'')+' '+String(r.stderr||'')).match(/\bcodex(?:-cli)?\s+([0-9][0-9A-Za-z.+-]*)/i)?.[1];if(r.status===0&&version)return {state:'ready',version}}catch{}
 }
 return {state:'missing',version:'unknown'};
}
function checkEnvironment(){const sshReady=['ssh','ssh-keygen','ssh-keyscan'].every(n=>fileExists(sshExe(n)));return {runtime:{state:'ready',version:process.versions.electron||'unknown'},ssh:{state:sshReady?'ready':'missing',version:sshReady?checkSshVersion():'unknown'},codex:detectCodex(),platform:process.platform}}
module.exports={official,codexCandidates,detectCodex,checkEnvironment};
