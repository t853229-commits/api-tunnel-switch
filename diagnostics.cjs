'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {atomic,readJSON,sshExe}=require('./core.cjs');
const {spawnSync}=require('node:child_process');
const STAGES=new Set(['app','port','device_key','host_key','ssh','api','codex','restore','credential','settings','state','export','auth_helper','usage']);
const CODES=new Set(['start','ok','not_needed','restored','merged','already_restored','failed','connected','connecting','reconnecting','disconnected','error','port_in_use','host_mismatch','ssh_auth','ssh_unavailable','ssh_network','ssh_timeout','api_unauthorized','api_http','api_timeout','api_unreachable','model_missing','api_format','config_conflict','config_format','credential_error','permission','missing_file','invalid_settings','unknown']);
const STATES=new Set(['connected','connecting','reconnecting','disconnected','error']);
function classify(err){
 const m=String(err?.message||err||'');const c=err?.code;
 if(c==='EACCES'||c==='EPERM')return 'permission';if(c==='ENOENT')return 'missing_file';
 if(/端口已被占用|EADDRINUSE/.test(m))return 'port_in_use';
 if(/指纹不匹配|主机指纹校验失败/.test(m))return 'host_mismatch';
 if(/SSH 公钥认证失败/.test(m))return 'ssh_auth';if(/SSH 工具不可用|系统 SSH 工具不可用/.test(m))return 'ssh_unavailable';
 if(/SSH 连接或转发未就绪/.test(m))return 'ssh_timeout';if(/SSH 网络连接|SSH 连接中断|SSH 已关闭/.test(m))return 'ssh_network';
 if(/HTTP (401|403)/.test(m))return 'api_unauthorized';if(/HTTP \d{3}/.test(m))return 'api_http';
 if(/API 检查超时/.test(m))return 'api_timeout';if(/API 不可达|健康检查失败/.test(m))return 'api_unreachable';
 if(/未包含所选模型/.test(m))return 'model_missing';if(/模型列表格式异常|模型列表过大/.test(m))return 'api_format';
 if(/其他程序|恢复日志与配置路径|同名供应商/.test(m))return 'config_conflict';if(/Codex 配置|原始配置|根配置|配置字段|配置格式|TOML/.test(m))return 'config_format';
 if(/凭据|decrypt|encrypt|API Key|not active|no config/.test(m))return 'credential_error';
 if(/请输入|请填写|端口必须|无效的 API|请填管理员/.test(m))return 'invalid_settings';
 return 'unknown';
}
function scalarVersion(s){const str=String(s||'');return /^[0-9][0-9A-Za-z.+-]{0,60}$/.test(str)?str:'unknown'}
function safeEvent(stage,code,fields={},time=new Date().toISOString()){const e={time:/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time)?time:new Date().toISOString(),stage:STAGES.has(stage)?stage:'app',code:CODES.has(code)?code:'unknown'};if(STATES.has(fields.state))e.state=fields.state;if(Number.isInteger(fields.attempt)&&fields.attempt>=0&&fields.attempt<100000)e.attempt=fields.attempt;if(typeof fields.desired==='boolean')e.desired=fields.desired;return e}
class Diagnostics{
 constructor(file){this.file=file;this.events=[];try{const d=readJSON(file);if(Array.isArray(d))this.events=d.slice(-200).filter(x=>x&&typeof x==='object').map(x=>safeEvent(x.stage,x.code,x,x.time))}catch{}}
 record(stage,code,fields){const e=safeEvent(stage,code,fields);this.events.push(e);this.events=this.events.slice(-200);try{atomic(this.file,JSON.stringify(this.events))}catch{}return e}
 failure(stage,error){return this.record(stage,classify(error))}
 report({version,flags={},status={},helperEvent=null,sshVersion='unknown',codexVersion='unknown'}={}){return {schema:1,createdAt:new Date().toISOString(),appVersion:scalarVersion(version),platform:process.platform,architecture:os.arch(),osRelease:scalarVersion(os.release()),electronVersion:scalarVersion(process.versions.electron),nodeVersion:scalarVersion(process.versions.node),sshClientVersion:scalarVersion(sshVersion),codexVersion:scalarVersion(codexVersion),status:safeEvent('state',status.state,status),flags:Object.fromEntries(['configSaved','apiKeyStored','deviceKeyPresent','restorePending','keyEncryptionAvailable'].map(k=>[k,flags[k]===true])),events:this.events.slice(-200),authHelperLast:helperEvent?safeEvent('auth_helper',helperEvent.code,{},helperEvent.time):null,privacy:'Only fixed event codes and version metadata. No host, username, model, free-form logs, secrets, config contents or file paths.'}}
}
function checkSshVersion(){try{const p=spawnSync(sshExe('ssh'),['-V'],{encoding:'utf8',windowsHide:true,timeout:2500,stdio:['ignore','pipe','pipe']});return (String(p.stderr||'')+' '+String(p.stdout||'')).match(/OpenSSH(?:_for_Windows)?_([0-9][0-9.p]+[a-z0-9]*)/i)?.[1]||'unknown'}catch{return 'unknown'}}
module.exports={Diagnostics,classify,safeEvent,checkSshVersion};
