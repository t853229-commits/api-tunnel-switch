'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {issue,openBundle,installBundle,registerCommand,revokeCommand}=require('../onboarding.cjs');
const cfg={host:'example.test',sshPort:22,user:'ats_tunnel',localPort:10769,remotePort:10769,basePath:'/v1',model:'@auto',fingerprint:'SHA256:'+'A'.repeat(43),autoReconnect:true};
function dest(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'ats-profile-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return {keys:path.join(d,'device'),cfgFile:path.join(d,'settings.json'),secretFile:path.join(d,'secret.enc'),enc:k=>'encrypted:'+k}}
test('independent device packages, encrypted secrets and no plaintext configuration',async t=>{
 const a=await issue(cfg,'Mac test','synthetic-token-123'),b=await issue(cfg,'AMD test','synthetic-token-456');
 assert.notEqual(a.id,b.id);assert.notEqual(a.passphrase,b.passphrase);assert(!a.encrypted.includes('synthetic-token'));assert(!a.encrypted.includes('example.test'));
 const pa=openBundle(a.encrypted,a.passphrase),pb=openBundle(b.encrypted,b.passphrase);
 assert.notEqual(pa.publicKey,pb.publicKey);assert.equal(pa.apiKey,'synthetic-token-123');assert(!Object.hasOwn(pa.config,'model'));
 assert(!a.register.includes(pa.privateKey));assert(!a.register.includes(pa.apiKey));assert(a.register.includes('allowtcpforwarding local'));assert(a.register.includes('permitopen="127.0.0.1:10769"'));assert(a.register.includes('command="/bin/false"'));assert(a.revoke.includes(a.id));
 assert.throws(()=>openBundle(a.encrypted,b.passphrase));
 const envelope=JSON.parse(a.encrypted);envelope.tag=Buffer.alloc(16).toString('base64');assert.throws(()=>openBundle(JSON.stringify(envelope),a.passphrase));
 const target=dest(t),result=installBundle(pa,target);assert.equal(result.label,'Mac test');assert.equal(fs.readFileSync(target.secretFile,'utf8'),'encrypted:synthetic-token-123');assert.equal(fs.readFileSync(path.join(target.keys,'id_ed25519'),'utf8'),pa.privateKey);
 const before=fs.readFileSync(target.cfgFile,'utf8');assert.throws(()=>installBundle(pb,target),/已有配置/);assert.equal(fs.readFileSync(target.cfgFile,'utf8'),before);
});
test('no api key bundle, tampered key pair rejected, malicious account rejected',async t=>{
 const a=await issue(cfg,'Mac',''),b=await issue(cfg,'other','');const pa=openBundle(a.encrypted,a.passphrase),pb=openBundle(b.encrypted,b.passphrase);
 const target=dest(t);assert.throws(()=>installBundle({...pa,publicKey:pb.publicKey},target));assert(!fs.existsSync(target.cfgFile));
 assert.equal(installBundle(pa,target).hasKey,false);assert(!fs.existsSync(target.secretFile));
 assert.throws(()=>registerCommand({...pa,config:{...cfg,user:'root'}}));assert.throws(()=>revokeCommand(a.id,'root'));
});

test('bootstrap is a reviewable scoped script; invalid input rejected',()=>{const {bootstrapCommand}=require('../onboarding.cjs');const script=bootstrapCommand('ats_tunnel',10769);assert(script.includes('sshd -t'));assert(script.includes('trap rollback EXIT'));assert(script.includes('Match User'));assert(script.includes('AllowTcpForwarding local'));assert(script.includes('PermitOpen 127.0.0.1:10769'));assert(script.includes('Existing account is not restricted as expected; no change'));assert.throws(()=>bootstrapCommand('root',10769));assert.throws(()=>bootstrapCommand('x;echo bad',10769));assert.throws(()=>bootstrapCommand('ats_tunnel',0));});
