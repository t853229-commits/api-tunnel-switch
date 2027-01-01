'use strict';
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const ENCRYPT=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$r=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($r))
`;
const DECRYPT=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$r=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($r))
`;
function invoke(script,input){const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');const r=spawnSync(exe,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,input,encoding:'utf8',timeout:10000,maxBuffer:8*1024*1024,stdio:['pipe','pipe','ignore']});if(r.error||r.status!==0||!r.stdout.trim())throw Error('Windows 凭据加密或解密失败');return r.stdout.trim()}
function protect(s,safeStorage){if(process.platform==='win32')return 'dpapi-v1:'+invoke(ENCRYPT,Buffer.from(s,'utf8').toString('base64'));if(!safeStorage?.isEncryptionAvailable())throw Error('系统加密凭据存储不可用');return 'native-v1:'+safeStorage.encryptString(s).toString('base64')}
function unprotect(s,safeStorage){if(s.startsWith('dpapi-v1:')&&process.platform==='win32')return Buffer.from(invoke(DECRYPT,s.slice(9)),'base64').toString('utf8');if(s.startsWith('native-v1:')&&safeStorage?.isEncryptionAvailable())return safeStorage.decryptString(Buffer.from(s.slice(10),'base64'));throw Error('凭据加密格式或系统存储不可用')}
module.exports={protect,unprotect};
