'use strict';
const {spawn}=require('node:child_process');
const {sshArgs,sshExe}=require('./core.cjs');
let child=null,closing=false,ready=false,buffer='';
function stop(){if(closing)return;closing=true;if(child&&!child.killed)child.kill();setTimeout(()=>process.exit(0),1000).unref();if(!child)process.exit(0)}
process.on('disconnect',stop);process.on('SIGTERM',stop);process.on('SIGINT',stop);
process.on('message',m=>{
 if(m.type==='stop'){stop();return}
 if(m.type!=='start'||child)return;
 const {config,key,known}=m;
 try{child=spawn(sshExe('ssh'),sshArgs(config,key,known),{windowsHide:true,stdio:['ignore','ignore','pipe']});child.stderr.on('data',b=>{buffer=(buffer+b.toString()).slice(-65536);if(!ready&&buffer.includes('Local forwarding listening on 127.0.0.1 port '+config.localPort+'.')){ready=true;process.send?.({type:'ready'})}});child.on('error',()=>{if(process.connected)process.send({type:'error',reason:'tool'});stop()});child.on('close',code=>{const reason=/Permission denied|No more authentication methods/i.test(buffer)?'auth':/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(buffer)?'host':/Address already in use|cannot listen to port/i.test(buffer)?'port':'network';if(process.connected)process.send({type:'closed',code,reason});process.exit(0)})}catch{process.send?.({type:'error'});stop()}
});
