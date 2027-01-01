'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const net=require('node:net');const http=require('node:http');const crypto=require('node:crypto');const {fork}=require('node:child_process');const {Server,utils}=require('ssh2');
const {deviceKey,verifyHost,apiProbe,assertFree,validate}=require('../core.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',()=>resolve(s.address().port))});
async function freePort(){const s=net.createServer();const p=await listen(s);await new Promise(r=>s.close(r));return p}
async function waitFree(port){for(let i=0;i<20;i++){try{await assertFree(port);return}catch{await sleep(150)}}throw Error('forward port still bound')}
function runGuard(c,key,known){const child=fork(path.join(__dirname,'..','guard.cjs'),[],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('real SSH guard ready timeout')),15000);child.on('message',m=>{if(m.type==='ready'){clearTimeout(timer);resolve()}else{clearTimeout(timer);reject(Error('guard reported '+m.type))}});child.on('exit',()=>{clearTimeout(timer);reject(Error('guard exited early'))});child.on('error',reject)});child.send({type:'start',config:c,key,known});return {child,ready,exit:()=>new Promise(r=>{if(child.exitCode!==null)return r();child.once('exit',r)})}}
test('real OpenSSH public-key tunnel, HTTP API, child cleanup after IPC loss', {timeout:55000}, async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ats-real-ssh-'));const mockConnections=new Set(),guardians=new Set();
 const host=await deviceKey(path.join(dir,'server'));const dev=await deviceKey(path.join(dir,'client'));
 const pub=utils.parseKey(dev.publicKey);assert(!(pub instanceof Error));
 const fingerprint='SHA256:'+crypto.createHash('sha256').update(Buffer.from(host.publicKey.split(' ')[1],'base64')).digest('base64').replace(/=+$/,'');
 const mock=http.createServer((req,res)=>{if(req.url!=='/v1/models'||req.headers.authorization!=='Bearer test-key-123'){res.statusCode=401;return res.end('{}')}res.setHeader('Content-Type','application/json');res.end('{"data":[{"id":"mock-model"}]}')});
 const remotePort=await listen(mock);
 const server=new Server({hostKeys:[fs.readFileSync(host.key)]},client=>{
  mockConnections.add(client);client.on('error',()=>{});client.on('close',()=>mockConnections.delete(client));
  client.on('authentication',ctx=>{
   if(ctx.username==='apiuser'&&ctx.method==='publickey'&&ctx.key.algo==='ssh-ed25519'&&ctx.key.data.equals(pub.getPublicSSH())&&(!ctx.signature||pub.verify(ctx.blob,ctx.signature,ctx.hashAlgo)===true))ctx.accept();else ctx.reject(['publickey']);
  });
  client.on('ready',()=>client.on('tcpip',(accept,reject,info)=>{
   if(info.destIP!=='127.0.0.1'||info.destPort!==remotePort)return reject();
   const stream=accept();const target=net.connect({host:'127.0.0.1',port:remotePort});stream.pipe(target).pipe(stream);target.on('error',()=>stream.destroy());stream.on('error',()=>target.destroy());stream.on('close',()=>target.destroy());
  }));
 });
 const sshPort=await listen(server);const localPort=await freePort();
 t.after(async()=>{for(const g of guardians)if(g.connected)g.disconnect();for(const c of mockConnections)c.end();await new Promise(r=>server.close(r));await new Promise(r=>mock.close(r));fs.rmSync(dir,{recursive:true,force:true})});
 const cfg=validate({host:'127.0.0.1',user:'apiuser',sshPort,localPort,remotePort,fingerprint,basePath:'/v1',model:'mock-model'});
 const known=await verifyHost(cfg,path.join(dir,'client'));
 const first=runGuard(cfg,dev.key,known);guardians.add(first.child);await first.ready;assert.equal(await apiProbe(cfg,'test-key-123'),true);await assert.rejects(apiProbe(cfg,'bad-key-123'));first.child.disconnect();await first.exit();await waitFree(localPort);
 const second=runGuard(cfg,dev.key,known);guardians.add(second.child);await second.ready;assert.equal(await apiProbe(cfg,'test-key-123'),true);second.child.send({type:'stop'});await second.exit();await waitFree(localPort);
});
