'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const net=require('node:net');
const http=require('node:http');
const cp=require('node:child_process');
const TOML=require('@iarna/toml');
const PROVIDER='api_tunnel_switch';
function atomic(file,data){fs.mkdirSync(path.dirname(file),{recursive:true}); const tmp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx'}); const fd=fs.openSync(tmp,'r+');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)};fs.renameSync(tmp,file)}finally{try{fs.unlinkSync(tmp)}catch(e){if(e.code!=='ENOENT')throw e}}}
function readJSON(file){try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e}}
function regularRead(p){try{const s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink())throw Error('配置不是普通文件，拒绝修改');return {exists:true,buf:fs.readFileSync(p),mode:s.mode&0o777}}catch(e){if(e.code==='ENOENT')return {exists:false,buf:Buffer.alloc(0),mode:0o600};throw e}}
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function remove(file){try{fs.unlinkSync(file)}catch(e){if(e.code!=='ENOENT')throw e}}
function validate(input){
 const host=String(input.host||'').trim(),user=String(input.user||'').trim(),fp=String(input.fingerprint||'').trim();
 if(!/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/.test(host)||host.includes('..'))throw Error('请输入有效的 SSH 地址（IPv4 或主机名）');
 if(!/^[a-z_][a-z0-9_.-]{0,31}$/i.test(user)||/^(root|administrator|admin)$/i.test(user))throw Error('请输入非管理员的 SSH 专用账号');
 function port(n){n=Number(n);if(!Number.isInteger(n)||n<1||n>65535)throw Error('端口必须在 1–65535 之间');return n}
 if(!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fp))throw Error('请填管理员确认的 Ed25519 SSH 指纹');
 const model=String(input.model||'').trim();if(!model||model.length>128||/[\x00-\x1f]/.test(model))throw Error('请填写模型 ID');
 const base=String(input.basePath||'/v1').trim();if(!/^\/[A-Za-z0-9_./-]{0,100}$/.test(base)||base.includes('..')||base.includes('//'))throw Error('无效的 API 路径');
 return {host,user,fingerprint:fp,sshPort:port(input.sshPort),localPort:port(input.localPort),remotePort:port(input.remotePort),basePath:base.replace(/\/$/,''),model,autoReconnect:input.autoReconnect!==false};
}
function assertKey(key){if(typeof key!=='string'||key.length<8||key.length>4096||/[\r\n\x00]/.test(key))throw Error('API Key 无效');return key}
function execute(exe,args,options={}){return new Promise((resolve,reject)=>{const ch=cp.spawn(exe,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],...options});let b=[],size=0,done=false;const finish=(err,val)=>{if(done)return;done=true;clearTimeout(timer);err?reject(err):resolve(val)};const timer=setTimeout(()=>{ch.kill();finish(Error('命令超时'))},15000);ch.stdout.on('data',c=>{size+=c.length;if(size>65536){ch.kill();finish(Error('输出过长'))}else b.push(c)});ch.stderr.resume();ch.on('error',()=>finish(Error('系统 SSH 工具不可用')));ch.on('close',n=>n===0?finish(null,Buffer.concat(b).toString()):finish(Error('SSH 工具执行失败')));})}
const sshExe=name=>process.platform==='win32'?path.join(process.env.SystemRoot||'C:\\Windows','System32','OpenSSH',name+'.exe'):'/usr/bin/'+name;
async function deviceKey(folder){fs.mkdirSync(folder,{recursive:true,mode:0o700});const key=path.join(folder,'id_ed25519');if(!fs.existsSync(key)){if(fs.existsSync(key+'.pub'))throw Error('密钥文件不完整，请管理员核对');await execute(sshExe('ssh-keygen'),['-q','-t','ed25519','-N','','-f',key,'-C','api-tunnel-device']);}if(!fs.existsSync(key+'.pub'))throw Error('密钥缺少公钥');return {key,publicKey:fs.readFileSync(key+'.pub','utf8').trim()}}
function verifyHostLine(lines,fingerprint){let candidates=[];for(const line of lines.split(/\r?\n/)){const [host,kind,b64]=line.trim().split(/\s+/);if(kind!=='ssh-ed25519'||!b64||!host)continue;const actual='SHA256:'+crypto.createHash('sha256').update(Buffer.from(b64,'base64')).digest('base64').replace(/=+$/,'');if(actual===fingerprint)candidates.push(line.trim())}if(!candidates.length)throw Error('SSH 主机指纹不匹配，已拒绝连接');return candidates.join('\n')+'\n'}
async function verifyHost(c,folder){const result=await execute(sshExe('ssh-keyscan'),['-T','5','-t','ed25519','-p',String(c.sshPort),c.host]);const line=verifyHostLine(result,c.fingerprint);const file=path.join(folder,'known_hosts');atomic(file,line);return file}
function assertFree(port){return new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',()=>reject(Error('本地端口已被占用，未启动隧道')));s.listen({host:'127.0.0.1',port,exclusive:true},()=>s.close(resolve))})}
function sshArgs(c,key,known){return ['-F','none','-v','-N','-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','PasswordAuthentication=no','-o','KbdInteractiveAuthentication=no','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+known,'-o','GlobalKnownHostsFile=none','-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=10','-o','ServerAliveCountMax=2','-o','ConnectTimeout=8','-o','ForwardAgent=no','-o','ForwardX11=no','-i',key,'-p',String(c.sshPort),'-L','127.0.0.1:'+c.localPort+':127.0.0.1:'+c.remotePort,c.user+'@'+c.host]}
function apiProbe(c,key){assertKey(key);return new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port:c.localPort,path:c.basePath+'/models',method:'GET',agent:false,headers:{Authorization:'Bearer '+key,Accept:'application/json'},timeout:5000},res=>{let size=0;const chunks=[];res.on('data',b=>{size+=b.length;if(size>1024*1024){req.destroy(Error('模型列表过大'))}else chunks.push(b)});res.on('end',()=>{if(res.statusCode!==200)return reject(Error('API 检查失败（HTTP '+res.statusCode+'）'));try{const body=JSON.parse(Buffer.concat(chunks));if(!Array.isArray(body.data)||!body.data.some(x=>x&&x.id===c.model))return reject(Error('模型列表未包含所选模型'));resolve(true)}catch{reject(Error('API 模型列表格式异常'))}})});req.on('timeout',()=>req.destroy(Error('API 检查超时')));req.on('error',()=>reject(Error('API 不可达')));req.end()})}
class ConfigTxn{
 constructor(file,journal,seal,open){this.file=file;this.journal=journal;this.seal=seal;this.open=open}
 inspect(){return readJSON(this.journal)}
 activate(c,helper){if(this.inspect())throw Error('存在未恢复的 Codex 配置');const before=regularRead(this.file);let doc=TOML.parse(before.buf.toString('utf8').replace(/^\uFEFF/,''));if(doc.model_providers?.[PROVIDER])throw Error('存在同名供应商配置，拒绝覆盖');doc.model=c.model;doc.model_provider=PROVIDER;doc.model_providers??={};doc.model_providers[PROVIDER]={name:'API Tunnel Switch',base_url:'http://127.0.0.1:'+c.localPort+c.basePath,wire_api:'responses',requires_openai_auth:false,auth:{command:helper.command,args:helper.args,timeout_ms:10000,refresh_interval_ms:0}};const after=Buffer.from(TOML.stringify(doc),'utf8');TOML.parse(after.toString());const j={version:1,file:this.file,exists:before.exists,mode:before.mode,beforeHash:hash(before.buf),afterHash:hash(after),before:this.seal(before.buf.toString('base64'))};atomic(this.journal,JSON.stringify(j));const now=regularRead(this.file);if(now.exists!==before.exists||hash(now.buf)!==j.beforeHash)throw Error('Codex 配置在同时被修改，已停止');atomic(this.file,after);if(before.exists&&process.platform!=='win32')fs.chmodSync(this.file,before.mode);}
 restore(){const j=this.inspect();if(!j)return 'none';if(j.version!==1||j.file!==this.file)throw Error('恢复日志与配置路径不一致');const now=regularRead(this.file),digest=hash(now.buf);if(now.exists===j.exists&&digest===j.beforeHash){remove(this.journal);return 'already-restored'}if(!now.exists||digest!==j.afterHash)throw Error('Codex 配置已被其他程序修改，未覆盖。请先人工核对恢复日志。');const b=Buffer.from(this.open(j.before),'base64');if(hash(b)!==j.beforeHash)throw Error('恢复内容校验失败');if(j.exists){atomic(this.file,b);if(process.platform!=='win32')fs.chmodSync(this.file,j.mode)}else remove(this.file);remove(this.journal);return 'restored'}
}
module.exports={atomic,readJSON,validate,assertKey,deviceKey,verifyHostLine,verifyHost,assertFree,sshArgs,sshExe,apiProbe,ConfigTxn,PROVIDER};
