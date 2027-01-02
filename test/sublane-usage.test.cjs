'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {normalizeMetrics,estimate,summarize,matchKey,readPersonalUsage}=require('../sublane-usage.cjs');
const KEY='sl_'+'A'.repeat(43),prefix=KEY.slice(0,11),id=7;
const row={requests:2,completed:2,duration_ms:900,input_tokens:1000,output_tokens:300,cached_tokens:250,input_reported:2,output_reported:2,cached_reported:2};
const catalog={unit:'micro_usd_per_million_tokens',prices:[{model:'mock-model',input:2000000,cached:500000,output:8000000,source:'synthetic'}]};
const now=Math.floor(Date.now()/1000),stats={time_zone:'UTC',from_day:now-3600,to_day:now+3600,tracking_since:now-7200,totals:row,keys:[{id:String(id),...row}],models:[{id:'mock-model',name:'mock-model',...row}]};
test('only uniquely owned key prefix maps to the matching key',()=>{assert.equal(matchKey([{id,prefix,enabled:true,revoked_at:null}],KEY),id);assert.throws(()=>matchKey([{id,prefix,enabled:true},{id:8,prefix,enabled:true}],KEY),/key_prefix_ambiguous/);assert.throws(()=>matchKey([{id,prefix:'sl_XYZABCDEFG',enabled:true}],KEY),/key_not_owned/);assert.throws(()=>matchKey([],'not-a-key'),/not_sublane_key/)});
test('complete stats price input, cached and output separately',()=>{const v=summarize(stats,catalog,id,1,now);assert.equal(v.inputTokens,1000);assert.equal(v.outputTokens,300);assert.equal(v.cachedTokens,250);assert.equal(v.costStatus,'complete');assert.equal(v.estimateUsd,0.004025);assert.equal(v.averageRequestMs,450);assert.equal(v.coveragePartial,false)});
test('unknown tokens and historical coverage are never shown as zero',()=>{const r={...row,input_reported:0,input_tokens:0};assert.equal(normalizeMetrics(r).input.value,null);const v=summarize({...stats,tracking_since:now+1},catalog,id,1,now);assert.equal(v.requests,null);assert.equal(v.inputTokens,null);assert.equal(v.estimateUsd,null)});
test('unpriced/partially reported models cannot appear fully billed',()=>{const m={...row,requests:1,input_reported:1,output_reported:1,cached_reported:1};const v=estimate([{id:'mock-model',...m}],normalizeMetrics(row),catalog,false);assert.equal(v.status,'partial');assert.equal(v.matchedRequests,1);assert.equal(estimate([{id:'different',...row}],normalizeMetrics(row),catalog,false).usd,null)});
test('unsupported or broadened key filter refused',()=>{assert.throws(()=>summarize({...stats,keys:undefined},catalog,id,1,now),/key_scope_unsupported/);assert.throws(()=>summarize({...stats,keys:[{id:'8',...row}]},catalog,id,1,now),/key_scope_unsupported/);assert.throws(()=>summarize({...stats,keys:[{id:String(id),...row,requests:3}]},catalog,id,1,now),/key_scope_mismatch/)});
test('only member session, own keys, scoped read-only API, no credential echoes',async()=>{const calls=[];const get=async(p,w)=>{calls.push({p,w});if(p==='/api/auth/state')return {initialized:true,user:{role:'member',id:12}};if(p.startsWith('/api/keys?'))return {keys:[{id,prefix,enabled:true}],total:1};if(p.startsWith('/api/me/usage?'))return stats;if(p==='/api/pricing')return catalog;throw Error('unexpected')};const d=await readPersonalUsage(get,KEY,7,3);assert.equal(d.days,7);assert(calls.every(v=>v.w===3));assert(calls.some(v=>v.p.includes('key_id=7&include_keys=1')));assert(!JSON.stringify(d).includes(KEY));assert(!JSON.stringify(calls).includes(KEY));assert(!calls.some(v=>v.p.includes('/secret')));await assert.rejects(readPersonalUsage(async()=>({initialized:true,user:{role:'unrecognized',id:1}}),KEY),/member_required/)});
test('member identity switch invalidates result',async()=>{let n=0;const get=async p=>{if(p==='/api/auth/state')return {initialized:true,user:{role:'member',id:++n}};if(p.startsWith('/api/keys?'))return {keys:[{id,prefix}],total:1};if(p.startsWith('/api/me/usage?'))return stats;return catalog};await assert.rejects(readPersonalUsage(get,KEY),/identity_changed/)});

test('server calendar timezone is displayed, invalid zone is not asserted as UTC',()=>{assert.equal(summarize(stats,catalog,id,1,now).timeZone,'UTC');assert.equal(summarize({...stats,time_zone:'bad/zone'},catalog,id,1,now).timeZone,'未确认')});
test('model top 20 does not imply full cost coverage',()=>{const m={...row,requests:1,input_reported:1,output_reported:1,cached_reported:1};const all={...row,requests:21,input_reported:21,output_reported:21,cached_reported:21};const models=Array.from({length:21},()=>({id:'mock-model',...m}));const v=estimate(models,normalizeMetrics(all),catalog,false);assert.equal(v.matchedRequests,20);assert.equal(v.status,'partial')});
test('administrator can view only personal endpoints and the proven own key',async()=>{const calls=[];const get=async p=>{calls.push(p);if(p==='/api/auth/state')return {initialized:true,user:{role:'admin',id:12}};if(p.startsWith('/api/keys?'))return {keys:[{id,prefix,enabled:true}],total:1};if(p.startsWith('/api/me/usage?'))return stats;if(p==='/api/pricing')return catalog;throw Error('unexpected')};assert.equal((await readPersonalUsage(get,KEY)).inputTokens,1000);assert(calls.some(p=>p.includes('key_id=7&include_keys=1')));assert(!calls.some(p=>/\/api\/(admin|usage|users|members)/.test(p)));await assert.rejects(readPersonalUsage(get,'sl_'+'B'.repeat(43)),/key_not_owned/)});


test('old server: explicit account total and verified retained key history',async()=>{
 const calls=[];const account={...stats,keys:undefined};
 const get=async p=>{calls.push(p);if(p==='/api/auth/state')return {initialized:true,user:{role:'member',id:12}};
 if(p.startsWith('/api/keys?'))return {keys:[{id,prefix,enabled:true}],total:1};
 if(p.startsWith('/api/me/usage?'))return account;
 if(p.startsWith('/api/me/requests?'))return {requests:[{id:90,key_id:id,user_id:12,started_at:now-100,input_tokens:70,output_tokens:20,cached_tokens:null}],next_cursor:0};
 if(p==='/api/pricing')return catalog;throw Error('unexpected')};
 const r=await readPersonalUsage(get,KEY,1);assert.equal(r.scope,'account');assert.equal(r.inputTokens,1000);assert.equal(r.keyHistory.inputTokens,70);assert.equal(r.keyHistory.cachedTokens,null);assert.equal(r.keyHistory.coveragePartial,true);
 assert(calls.includes('/api/me/usage?days=1'));assert(calls.some(p=>p.startsWith('/api/me/requests?')));
 const long=await readPersonalUsage(get,KEY,30);assert.equal(long.scope,'account');assert.equal(long.keyHistory,undefined)
});
test('old server: other-key or other-user records never contribute to device totals',async()=>{
 const get=async p=>{if(p==='/api/auth/state')return {initialized:true,user:{role:'admin',id:12}};
 if(p.startsWith('/api/keys?'))return {keys:[{id,prefix,enabled:true}],total:1};
 if(p.startsWith('/api/me/usage?'))return {...stats,keys:undefined};
 if(p.startsWith('/api/me/requests?'))return {requests:[{id:90,key_id:999,user_id:12,started_at:now-100,input_tokens:70000}],next_cursor:0};
 return catalog};
 const r=await readPersonalUsage(get,KEY,1);assert.equal(r.scope,'account');assert.equal(r.inputTokens,1000);assert.equal(r.keyHistory,undefined)
});
