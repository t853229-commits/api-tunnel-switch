'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {Controller}=require('../controller.cjs');
const tick=ms=>new Promise(r=>setTimeout(r,ms));
function make({prepare=async()=>({}),probe=async()=>true,autoReconnect=true}={}){let active=false,created=0,guard;
 const txn={activate(){assert(!active);active=true},restore(){active=false}};
 const controller=new Controller({prepare,probe,txn,helper:{},monitorMs:100000,retryDelay:()=>10,spawnGuard:()=>{let alive=true,f=()=>{};created++;return guard={ready:Promise.resolve(),alive:()=>alive,onLost:fn=>{f=fn},stop:async()=>{alive=false},lose:()=>{alive=false;f()}}}});
 return {controller,config:{autoReconnect},active:()=>active,guard:()=>guard,created:()=>created}
}
test('connect only after validation; disconnect restores',async()=>{const x=make();await x.controller.connect(x.config,'k');assert.equal(x.controller.state,'connected');assert(x.active());await x.controller.disconnect();assert(!x.active());assert.equal(x.controller.state,'disconnected');assert(!x.guard().alive())});
test('failed API does not activate or leave child',async()=>{const x=make({probe:async()=>{throw Error('bad key')},autoReconnect:false});await x.controller.connect(x.config,'k');assert.equal(x.controller.state,'error');assert(!x.active());assert(!x.guard().alive())});
test('recover then reconnect after disconnect; intentional disconnect cancels retries',async()=>{const x=make();await x.controller.connect(x.config,'k');x.guard().lose();await tick(2);assert(!x.active());await tick(30);assert.equal(x.created(),2);assert(x.active());x.guard().lose();await x.controller.disconnect();await tick(30);assert.equal(x.created(),2);assert(!x.active())});
test('disconnect during pending validation never starts SSH',async()=>{let resolve;const x=make({prepare:()=>new Promise(r=>resolve=r)});const p=x.controller.connect(x.config,'k');await tick(1);await x.controller.disconnect();resolve({});await p;assert.equal(x.created(),0);assert(!x.active())});

test('transient outage keeps trying until intentional disconnect, then cancels',async()=>{let n=0;const x=make({prepare:async()=>{if(n++>0)throw Error('network unavailable');return {}}});await x.controller.connect(x.config,'k');x.guard().lose();await tick(140);assert(x.controller.desired);assert(x.controller.attempt>6);const count=n;await x.controller.disconnect();await tick(30);assert.equal(n,count);assert(!x.active())});
test('auth or fingerprint errors terminate retries',async()=>{let n=0;const x=make({prepare:async()=>{if(n++>0)throw Error('SSH 主机指纹不匹配');return {}}});await x.controller.connect(x.config,'k');x.guard().lose();await tick(50);assert.equal(x.controller.state,'error');assert(!x.controller.desired);assert.equal(n,2)});
