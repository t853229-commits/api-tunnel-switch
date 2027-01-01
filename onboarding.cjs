'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const {deviceKey,validate,assertKey,sshExe,atomic}=require('./core.cjs');
const FORMAT='ats-device-v1',MAX=128*1024;
const password=()=>crypto.randomBytes(18).toString('base64url');
function derive(pass,salt){
 if(typeof pass!=='string'||pass.length<16||pass.length>256)throw Error('请输入至少16位的配对密码');
 return crypto.scryptSync(pass,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});
}
function label(v){v=String(v||'').trim();if(!v||v.length>64||/[\x00-\x1f]/.test(v))throw Error('请填写设备名称');return v}
function publicLine(v){const m=/^ssh-ed25519 ([A-Za-z0-9+/]+={0,2})(?: [^\r\n]*)?$/.exec(String(v).trim());if(!m||Buffer.from(m[1],'base64').length!==51)throw Error('设备公钥格式异常');return 'ssh-ed25519 '+m[1]}
function clean(p){if(!p||p.version!==1||!/^ats-[a-f0-9]{32}$/.test(p.id))throw Error('配置包版本不支持');const config=validate(p.config);
 const key=String(p.privateKey||'');if(key.length>4096||!/^-----BEGIN OPENSSH PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END OPENSSH PRIVATE KEY-----\r?\n?$/.test(key))throw Error('设备私钥格式异常');
 return {version:1,id:p.id,label:label(p.label),config,publicKey:publicLine(p.publicKey),privateKey:key,apiKey:p.apiKey?assertKey(p.apiKey):''};
}
function sealBundle(p,pass){const payload=clean(p),salt=crypto.randomBytes(16),iv=crypto.randomBytes(12),key=derive(pass,salt);try{
 const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(FORMAT));const data=Buffer.concat([cipher.update(JSON.stringify(payload),'utf8'),cipher.final()]);
 return JSON.stringify({format:FORMAT,salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')});
 }finally{key.fill(0)}}
function openBundle(text,pass){if(typeof text!=='string'||Buffer.byteLength(text)>MAX)throw Error('配置包大小异常');let v;try{v=JSON.parse(text)}catch{throw Error('不是有效配置包')}
 if(v.format!==FORMAT)throw Error('配置包格式不支持');
 function decode(x,n){if(typeof x!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(x))throw Error('配置包损坏');const b=Buffer.from(x,'base64');if(n&&b.length!==n)throw Error('配置包损坏');return b}
 const salt=decode(v.salt,16),iv=decode(v.iv,12),tag=decode(v.tag,16),data=decode(v.data);const key=derive(pass,salt);let plain;try{
 const d=crypto.createDecipheriv('aes-256-gcm',key,iv);d.setAAD(Buffer.from(FORMAT));d.setAuthTag(tag);plain=Buffer.concat([d.update(data),d.final()]);
 return clean(JSON.parse(plain.toString('utf8')));
 }catch{throw Error('无法解密：配对密码错误或配置包损坏')}finally{key.fill(0);plain?.fill(0)}}
function registerCommand(p){p=clean(p);const u=p.config.user,port=p.config.remotePort,id=p.id,line='restrict,port-forwarding,permitopen="127.0.0.1:'+port+'",command="/bin/false" '+p.publicKey+' '+id;
 // Require the already configured forwarding-only account. Never modify sshd, root, or other keys.
 return [
 '(', 'set -eu',
 'u='+u,
 'id -u "$u" >/dev/null',
 'test "$(id -u "$u")" -ne 0',
 'test "$(id -Gn "$u" | tr " " "\\n" | grep -Ec "^(sudo|wheel|root|admin)$" || true)" -eq 0',
 'cfg=$(sshd -T -C "user=$u,host=localhost,addr=127.0.0.1")',
 'printf "%s\\n" "$cfg" | grep -qx "allowtcpforwarding local"',
 'printf "%s\\n" "$cfg" | grep -qx "permitopen 127.0.0.1:'+port+'"',
 'printf "%s\\n" "$cfg" | grep -qx "passwordauthentication no"',
 'printf "%s\\n" "$cfg" | grep -qx "kbdinteractiveauthentication no"',
 'home=$(getent passwd "$u" | cut -d: -f6)',
 'test -n "$home" && test "$home" != / && test "$home" != /root',
 'test ! -L "$home" && test ! -L "$home/.ssh" && test ! -L "$home/.ssh/authorized_keys"',
 'install -d -m 700 -o "$u" -g "$(id -gn "$u")" "$home/.ssh"',
 'f="$home/.ssh/authorized_keys"',
 'touch "$f"; chown "$u:$(id -gn "$u")" "$f"; chmod 600 "$f"',
 'line=\''+line+'\'',
 'if grep -Fqx "$line" "$f"; then echo "already authorized"; elif grep -Fq "'+p.publicKey.split(' ')[1]+'" "$f"; then echo "key already exists with different rules; stop" >&2; exit 1; else printf "\\n%s\\n" "$line" >> "$f"; fi',
 'echo "AUTHORIZED '+id+'"',')'
 ].join('\n');
}
function revokeCommand(id,user){if(!/^ats-[a-f0-9]{32}$/.test(id)||!/^[a-z_][a-z0-9_.-]{0,31}$/i.test(user)||/^(root|admin|administrator)$/i.test(user))throw Error('撤销参数无效');return [
 '(', 'set -eu','u='+user,'id -u "$u" >/dev/null','test "$(id -u "$u")" -ne 0',
 'home=$(getent passwd "$u" | cut -d: -f6)','test -n "$home" && test "$home" != / && test "$home" != /root',
 'f="$home/.ssh/authorized_keys"','test -f "$f" && test ! -L "$f" && test ! -L "$home/.ssh" && test ! -L "$home"',
 'grep -E "^restrict,port-forwarding,.* '+id+'$" "$f" >/dev/null || { echo "already absent"; exit 0; }',
 'tmp=$(mktemp "$home/.ssh/.ats-revoke.XXXXXX")','trap \'rm -f "$tmp"\' EXIT',
 'awk \'!(/^restrict,port-forwarding,/ && $NF=="'+id+'")\' "$f" > "$tmp"',
 'chown "$u:$(id -gn "$u")" "$tmp"; chmod 600 "$tmp"; mv "$tmp" "$f"',
 'echo "REVOKED '+id+'"',')'
 ].join('\n')}
async function issue(config,name,apiKey){config=validate(config);name=label(name);if(apiKey)assertKey(apiKey);const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ats-issue-'));try{
 const k=await deviceKey(folder);const p=clean({version:1,id:'ats-'+crypto.randomBytes(16).toString('hex'),label:name,config,apiKey,publicKey:k.publicKey,privateKey:fs.readFileSync(k.key,'utf8')});const pass=password();return {encrypted:sealBundle(p,pass),passphrase:pass,id:p.id,label:p.label,register:registerCommand(p),revoke:revokeCommand(p.id,config.user)};
 }finally{for(const n of ['id_ed25519','id_ed25519.pub'])try{fs.unlinkSync(path.join(folder,n))}catch(e){if(e.code!=='ENOENT')throw e}fs.rmdirSync(folder)}}
function securePairFiles(key){
 // OpenSSH creates restrictive ACLs on Windows. Overwrite only these fresh files in place.
 cp.execFileSync(sshExe('ssh-keygen'),['-q','-t','ed25519','-N','','-f',key,'-C','ats-import'],{windowsHide:true,timeout:10000,stdio:['ignore','ignore','ignore']});
}
function verifyPair(p){const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ats-verify-'));const key=path.join(folder,'id_ed25519');try{securePairFiles(key);fs.writeFileSync(key,p.privateKey,{flag:'w'});const pub=cp.execFileSync(sshExe('ssh-keygen'),['-y','-f',key],{encoding:'utf8',windowsHide:true,timeout:5000,stdio:['ignore','pipe','ignore']});if(publicLine(pub)!==p.publicKey)throw Error('配置包中的公私钥不匹配')}finally{for(const f of [key,key+'.pub'])if(fs.existsSync(f))fs.unlinkSync(f);fs.rmdirSync(folder)}}
function installBundle(p,{keys,cfgFile,secretFile,enc}){
 p=clean(p);verifyPair(p);
 // Fresh installs only: avoid replacing the known-good local identity and credentials.
 for(const f of [cfgFile,secretFile,path.join(keys,'id_ed25519'),path.join(keys,'id_ed25519.pub')])if(fs.existsSync(f))throw Error('此设备已有配置；为避免覆盖，请保留原配置，使用新设备导入');
 const encrypted=p.apiKey?enc(p.apiKey):null;const writes=[[cfgFile,JSON.stringify(p.config)]];
 if(encrypted)writes.push([secretFile,encrypted]);const written=[];const key=path.join(keys,'id_ed25519');try{
 fs.mkdirSync(keys,{recursive:true,mode:0o700});securePairFiles(key);written.push(key,key+'.pub');fs.writeFileSync(key,p.privateKey,{flag:'w'});fs.writeFileSync(key+'.pub',p.publicKey+' '+p.id+'\\n',{flag:'w'});
 for(const [f,v] of writes){fs.mkdirSync(path.dirname(f),{recursive:true,mode:0o700});fs.writeFileSync(f,v,{flag:'wx',mode:0o600});written.push(f)}
 }catch(e){for(const f of written.reverse())fs.unlinkSync(f);throw e}return {label:p.label,hasKey:!!encrypted,config:p.config,id:p.id};
}
function bootstrapCommand(user,remotePort){
 user=String(user||'').trim();remotePort=Number(remotePort);if(!/^[a-z_][a-z0-9_.-]{0,31}$/i.test(user)||/^(root|admin|administrator)$/i.test(user)||!Number.isInteger(remotePort)||remotePort<1||remotePort>65535)throw Error('请填写专用账号和目标端口');
 const expected='permitopen 127.0.0.1:'+remotePort;
 return ['(','set -eu','u='+user,'test "$(id -u)" -eq 0','command -v sshd >/dev/null',
 'check() { effective=$(sshd -T -C "user=$u,host=localhost,addr=127.0.0.1"); printf "%s\\n" "$effective" | grep -qx "allowtcpforwarding local" && printf "%s\\n" "$effective" | grep -qx "'+expected+'" && printf "%s\\n" "$effective" | grep -qx "forcecommand /bin/false" && printf "%s\\n" "$effective" | grep -qx "passwordauthentication no" && printf "%s\\n" "$effective" | grep -qx "kbdinteractiveauthentication no"; }',
 'if id "$u" >/dev/null 2>&1; then test "$(id -u "$u")" -ne 0; if check; then echo "Existing restricted account OK"; else echo "Existing account is not restricted as expected; no change" >&2; exit 1; fi;',
 'else',
 '  test -f /etc/ssh/sshd_config && test ! -L /etc/ssh/sshd_config',
 '  sshd -t',
 '  service=""',
 '  if systemctl is-active --quiet sshd; then service=sshd; elif systemctl is-active --quiet ssh; then service=ssh; else echo "Unsupported SSH service; no change" >&2; exit 1; fi',
 '  sshd -T | grep -qx "usepam yes" || { echo "PAM unavailable; locked-account authentication needs manual review" >&2; exit 1; }',
 '  shell=$(command -v nologin); test -n "$shell"',
 '  useradd -m -s "$shell" "$u"',
 '  cfg=/etc/ssh/sshd_config',
 '  bak=$(mktemp /etc/ssh/sshd_config.ats-backup.XXXXXX)',
 '  cp -p "$cfg" "$bak"',
 '  done_ok=0',
 '  rollback() { if [ "$done_ok" -eq 0 ]; then cp -p "$bak" "$cfg"; sshd -t && systemctl reload "$service" || true; echo "SSH config rolled back; newly created account has no keys" >&2; fi; }',
 '  trap rollback EXIT',
 '  printf "\\n# API Tunnel Switch dedicated account\\nMatch User %s\\n    AuthenticationMethods publickey\\n    PasswordAuthentication no\\n    KbdInteractiveAuthentication no\\n    AllowTcpForwarding local\\n    PermitOpen 127.0.0.1:'+remotePort+'\\n    PermitTTY no\\n    X11Forwarding no\\n    AllowAgentForwarding no\\n    PermitTunnel no\\n    PermitUserRC no\\n    ForceCommand /bin/false\\nMatch all\\n" "$u" >> "$cfg"',
 '  sshd -t; check',
 '  systemctl reload "$service"',
 '  done_ok=1; trap - EXIT',
 '  echo "Dedicated account initialized. Backup: $bak"',
 'fi',
 'ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub',
 ')'].join('\n');
}
module.exports={bootstrapCommand,sealBundle,openBundle,issue,installBundle,registerCommand,revokeCommand,MAX};
