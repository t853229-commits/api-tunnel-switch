'use strict';
// Independent client of the documented/read-only SubLane member usage API.
// No request bodies, credentials, raw API responses or identity are persisted.
const DAYS=new Set([1,7,30]);
const int=v=>Number.isSafeInteger(v)&&v>=0?v:null;
class UsageError extends Error{constructor(code){super(code);this.code=code}}
function finiteWorkspace(v){const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:1}
function currency(v){return typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null}
function normalizeMetrics(raw){
 if(!raw||typeof raw!=='object')throw new UsageError('usage_schema');
 const requests=int(raw.requests);if(requests===null)throw new UsageError('usage_schema');
 const value=(field,reported)=>{const n=int(raw[field]),r=int(raw[reported]);if(n===null||r===null||r>requests)return {value:null,reported:null};if(requests===0)return {value:0,reported:0};return {value:r===0?null:n,reported:r}};
 return {requests,input:value('input_tokens','input_reported'),output:value('output_tokens','output_reported'),cached:value('cached_tokens','cached_reported'),durationMs:int(raw.duration_ms),completed:int(raw.completed)};
}
function sameMetric(a,b){return a.requests===b.requests&&['input','output','cached'].every(k=>a[k].value===b[k].value&&a[k].reported===b[k].reported)}
function pricingMap(catalog){const out=new Map();if(catalog?.unit!=='micro_usd_per_million_tokens'||!Array.isArray(catalog.prices))return out;
 for(const r of catalog.prices.slice(0,20000)){if(typeof r?.model!=='string'||!r.model||r.model.length>256||out.has(r.model))continue;const rates=[int(r.input),int(r.cached),int(r.output)];if(rates.every(n=>n!==null&&n<=1e12))out.set(r.model,rates)}
 return out;
}
function estimate(models,totals,catalog,coveragePartial){
 if(totals.requests===0)return {usd:coveragePartial?null:0,status:coveragePartial?'unknown':'complete',matchedRequests:0};
 const rates=pricingMap(catalog);let numerator=0n,matched=0,modelCount=0;
 for(const raw of models.slice(0,20)){
  const m=normalizeMetrics(raw);if(!m.requests)continue;
  const rate=rates.get(raw.id)||rates.get(raw.name);if(!rate)continue;
  const [i,o,c]=[m.input,m.output,m.cached];
  if(i.value===null||o.value===null||c.value===null||i.reported!==m.requests||o.reported!==m.requests||c.reported!==m.requests||c.value>i.value)continue;
  numerator+=BigInt(i.value-c.value)*BigInt(rate[0])+BigInt(c.value)*BigInt(rate[1])+BigInt(o.value)*BigInt(rate[2]);matched+=m.requests;modelCount++;
 }
 if(matched>totals.requests)return {usd:null,status:'unknown',matchedRequests:0};
 if(modelCount===0)return {usd:null,status:'unknown',matchedRequests:0};
 const microUsd=(numerator+500000n)/1000000n;
 if(microUsd>BigInt(Number.MAX_SAFE_INTEGER))return {usd:null,status:'unknown',matchedRequests:0};
 return {usd:Number(microUsd)/1000000,status:!coveragePartial&&matched===totals.requests?'complete':'partial',matchedRequests:matched};
}
function safeZone(z){if(typeof z!=='string'||z.length>64||!/^[A-Za-z0-9_+\-/]+$/.test(z))return '未确认';try{new Intl.DateTimeFormat('en-US',{timeZone:z}).format();return z}catch{return '未确认'}}
function summarize(stats,catalog,keyID,days,nowSeconds=Math.floor(Date.now()/1000)){
 if(!DAYS.has(days)||!Array.isArray(stats?.keys)||stats.keys.length!==1||String(stats.keys[0]?.id)!==String(keyID))throw new UsageError('key_scope_unsupported');
 const totals=normalizeMetrics(stats.totals),key=normalizeMetrics(stats.keys[0]);if(!sameMetric(totals,key))throw new UsageError('key_scope_mismatch');
 return summarizeAccount(stats,catalog,days,nowSeconds,'key');
}
function summarizeAccount(stats,catalog,days,nowSeconds=Math.floor(Date.now()/1000),scope='account'){
 if(!DAYS.has(days))throw new UsageError('usage_period');const totals=normalizeMetrics(stats?.totals);
 const from=int(stats.from_day),to=int(stats.to_day),since=int(stats.tracking_since);if(from===null||to===null||since===null||from>=to)throw new UsageError('usage_schema');
 const available=since<Math.min(nowSeconds,to),coveragePartial=!available||since>from;
 const cost=available?estimate(Array.isArray(stats.models)?stats.models:[],totals,catalog,coveragePartial):{usd:null,status:'unknown',matchedRequests:0};
 const token=k=>available?totals[k].value:null;
 return {scope,days,timeZone:safeZone(stats.time_zone),requests:available?totals.requests:null,inputTokens:token('input'),outputTokens:token('output'),cachedTokens:token('cached'),reported:{input:totals.input.reported,output:totals.output.reported,cached:totals.cached.reported},coveragePartial,estimateUsd:currency(cost.usd),costStatus:cost.status,pricedRequests:cost.matchedRequests,averageRequestMs:available&&totals.requests>0&&totals.durationMs!==null?Math.round(totals.durationMs/totals.requests):null,updatedAt:new Date(nowSeconds*1000).toISOString()};
}
function matchKey(keys,secret){if(typeof secret!=='string'||!/^sl_[A-Za-z0-9_-]{43}$/.test(secret))throw new UsageError('not_sublane_key');const matches=keys.filter(k=>Number.isSafeInteger(k?.id)&&k.id>0&&typeof k.prefix==='string'&&/^sl_[A-Za-z0-9_-]{5,17}$/.test(k.prefix)&&secret.startsWith(k.prefix)&&k.revoked_at==null&&k.enabled!==false);const ids=new Set(matches.map(x=>x.id));if(ids.size!==1)throw new UsageError(ids.size?'key_prefix_ambiguous':'key_not_owned');return [...ids][0]}
async function getMember(get,workspace,signal){const auth=await get('/api/auth/state',workspace,signal);if(!auth?.initialized)throw new UsageError('login_required');if(auth.needs_workspace)throw new UsageError('workspace_required');if(!auth.user)throw new UsageError('login_required');if(!['member','admin'].includes(auth.user.role)||!Number.isSafeInteger(auth.user.id)||auth.user.id<=0)throw new UsageError('member_required');return auth.user.id}
async function readPersonalUsage(get,secret,days=1,workspace=1,signal){
 if(!DAYS.has(days))throw new UsageError('usage_period');
 const ws=finiteWorkspace(workspace),uid=await getMember(get,ws,signal);
 const keys=[];for(let page=1;page<=10;page++){const r=await get('/api/keys?page='+page+'&limit=100&include_revoked=false',ws,signal);if(!Array.isArray(r?.keys)||r.keys.length>100)throw new UsageError('key_schema');keys.push(...r.keys);if(r.keys.length<100||Number.isSafeInteger(r.total)&&keys.length>=r.total)break;if(page===10)throw new UsageError('too_many_keys')}
 const keyID=matchKey(keys,secret);
 let stats=null;try{stats=await get('/api/me/usage?days='+days+'&key_id='+keyID+'&include_keys=1',ws,signal)}catch(e){if(!['http_error','invalid_response'].includes(e.code))throw e}
 let catalog=null;try{catalog=await get('/api/pricing',ws,signal)}catch(e){if(e.code==='login_required'||e.code==='member_required')throw e}
 let view;
 try{view=summarize(stats,catalog,keyID,days)}catch(e){
  if(!['key_scope_unsupported','key_scope_mismatch','usage_schema'].includes(e.code))throw e;
  // Older servers return account aggregates even with key_id. Never label them as key totals.
  const account=await get('/api/me/usage?days='+days,ws,signal);
  view=summarizeAccount(account,catalog,days);
  // Request history is limited to seven days and may be pruned. Report observed rows only.
  if(days<=7){try{view.keyHistory=await readKeyHistory(get,ws,uid,keyID,account,signal)}catch(e){if(e.code==='login_required')throw e}}
 }
 if(await getMember(get,ws,signal)!==uid)throw new UsageError('identity_changed');
 return view;
}
async function readKeyHistory(get,ws,uid,keyID,stats,signal){
 const from=int(stats?.from_day),until=Math.min(int(stats?.to_day)??0,Math.floor(Date.now()/1000)+1);
 if(from===null||from>=until)throw new UsageError('usage_schema');
 const seen=new Set(),vals=[0,0,0],reported=[0,0,0];let cursor=0,count=0,truncated=false;
 for(let page=0;page<10;page++){
  const r=await get('/api/me/requests?cursor='+cursor+'&key_id='+keyID+'&from='+from+'&until='+until,ws,signal);
  if(!Array.isArray(r?.requests)||r.requests.length>100||!Number.isSafeInteger(r.next_cursor)||r.next_cursor<0)throw new UsageError('usage_schema');
  for(const q of r.requests){
   if(!Number.isSafeInteger(q.id)||q.id<=0||seen.has(q.id)||q.key_id!==keyID||q.user_id!==uid||!Number.isSafeInteger(q.started_at)||q.started_at<from||q.started_at>=until)throw new UsageError('key_scope_mismatch');
   seen.add(q.id);count++;
   ['input_tokens','output_tokens','cached_tokens'].forEach((k,i)=>{const n=int(q[k]);if(n!==null){vals[i]+=n;reported[i]++;if(!Number.isSafeInteger(vals[i]))throw new UsageError('usage_schema')}});
  }
  if(!r.next_cursor)break;if(cursor&&r.next_cursor>=cursor)throw new UsageError('usage_schema');cursor=r.next_cursor;
  if(page===9)truncated=true;
 }
 return {requests:count,inputTokens:reported[0]?vals[0]:null,outputTokens:reported[1]?vals[1]:null,cachedTokens:reported[2]?vals[2]:null,truncated,coveragePartial:true};
}
const labels={login_required:'请先登录 SubLane 本人账户',workspace_required:'请在登录页选择工作空间',member_required:'无法验证此账号身份，请重新登录本人账户',not_sublane_key:'当前 API Key 不是 SubLane 格式',key_not_owned:'登录账号没有这把设备 API Key',key_prefix_ambiguous:'发现重名密钥前缀，无法确定设备身份',too_many_keys:'密钥数量过多，暂不汇总',key_schema:'当前 SubLane 版本的密钥接口不兼容',key_scope_unsupported:'当前 SubLane 版本未证明按 Key 统计，已停止，未用全部用量替代',key_scope_mismatch:'按密钥统计校验不一致，已停止',usage_schema:'当前用量格式无法验证',usage_period:'不支持该统计周期',identity_changed:'登录身份发生变化，请重新登录',http_error:'统计服务暂不可用',timeout:'统计请求超时',invalid_response:'统计接口返回格式异常',disconnected:'请先连接通道',unknown:'统计暂不可用'};
function usageMessage(e){return labels[e?.code]||labels.unknown}
module.exports={UsageError,finiteWorkspace,normalizeMetrics,estimate,summarize,matchKey,getMember,readPersonalUsage,usageMessage};
