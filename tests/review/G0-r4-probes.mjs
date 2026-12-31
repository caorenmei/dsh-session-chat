import {is} from '../../packages/contracts/index.js'
// From root: node tests/review/G0-r4-probes.mjs. Synthetic data only.
const copy=x=>JSON.parse(JSON.stringify(x))
let n=0, bad=0
function check(label,x,expected=true,guard='HostChain'){
  const actual=is(guard,copy(x))
  console.log(++n,guard,label,'expected',expected,'actual',actual,actual===expected?'OK':'MISMATCH')
  if(actual!==expected) bad++
}
const groupId='room', chainId='thread', base={groupId,chainId}, state='active'
const person=(sessionId,bindingId=sessionId+'1')=>({sessionId,bindingId})
const A=person('A'),B=person('B'),C=person('C'), current={admin:A,members:[B,C]}
const author=({sessionId})=>({kind:'session',sessionId}),owner={kind:'owner'}
const pub=(...people)=>({visibility:'public',mentions:people.map(p=>p.sessionId)})
const dm=p=>({visibility:'private',recipient:author(p)})
const root=scope=>({...base,messageId:'start',requestId:'send',sender:owner,body:'start',scope})
const history=[root(pub(B)),{...root(pub(C)),messageId:'via',requestId:'first',sender:author(B),parentMessageId:'start'},
  {...root(pub(A,B)),messageId:'end',requestId:'second',sender:author(C),parentMessageId:'via'}]
const humanRootMessageId='start'
function meter(operation,deliveryCount=0){
  const policy={rate:90,quota:90,hops:90,deliveries:90,windowDurationMs:200,quotaUnit:'unit',
    costs:{dispatch:1,claim:1,retry:1,wake:1,reply:1}}
  const counter=used=>({used,limit:90})
  const snapshot=k=>({chainId,humanRootMessageId,windowStartMs:0,windowDurationMs:200,
    hops:counter(3+k*Number(operation==='dispatch')),deliveries:counter(8+k*deliveryCount),
    quota:counter(12+k),rate:counter(12+k)})
  return {operation,deliveryCount,policy,nowMs:10,charge:{before:snapshot(0),after:snapshot(1)}}
}
const out=deliveryId=>({outboxId:'notice'+deliveryId,attempts:0,status:'pending',wake:{hint:'claim',deliveryId}})
const receipt=(sender,requestId,committed)=>({key:{sender,requestId},contentDigest:'fixture',committed})
const msgReceipt=m=>receipt(m.sender,m.requestId,{kind:'message',messageId:m.messageId})
const item=(deliveryId,recipient,source,status='queued')=>({...base,deliveryId,recipient,source,status,memory:{}})
const grant=({deliveryId,recipient})=>({claimId:'grant'+deliveryId,key:{deliveryId,recipient}})
const batchId='split', planKey='decompose'
const planReceipt=receipt(author(A),planKey,{kind:'dispatch',batchId})
const plan=(p=C)=>({...base,batchId,requestId:planKey,admin:A,instruction:'two parts',
  tasks:[B,p].map((recipient,j)=>({taskId:'t'+j,deliveryId:'job'+j,recipient,instruction:'part'+j}))})
const jobs=batch=>batch.tasks.map(t=>item(t.deliveryId,t.recipient,{batchId,taskId:t.taskId}))
const pin=path=>({humanRootMessageId,path})
function dispatch(path,batch=plan()){
  const inbox=jobs(batch),automation=meter('dispatch',inbox.length)
  return {...pin(path),automatic:{state,current,caller:A,automation,commit:{batch,inbox,receipt:planReceipt,
    budget:automation.charge.after,outbox:inbox.map(i=>out(i.deliveryId))}}}
}
function consume(path,op,batch=plan(),j=0){
  const original=jobs(batch)[j],t=batch.tasks[j],caller=t.recipient,common={...pin(path),batch,original}
  if(op==='wake')return {...common,item:original,automation:meter(op),wake:out(original.deliveryId).wake,state}
  const recover=op==='recover'
  if(recover) original.status='claimed'
  const g=grant(original),claimId=g.claimId
  const access={caller,current:caller,item:original,grant:g,...(recover?
    {state:'pending_rebind',operation:'recover_claim',existingClaimId:claimId,followOn:false}:
    {state,operation:'claim',automation:meter('claim')})}
  const work={taskId:t.taskId,instruction:t.instruction}
  return {...common,read:{access,output:{ok:true,value:{claimId,work,access:recover?'recovered':'first'}}}}
}
const routes=path=>path.flatMap(m=>(m.scope.mentions?.length?m.scope.mentions:
  [m.scope.recipient?.sessionId??'A']).map(s=>item(m.messageId+s,person(s),{messageId:m.messageId},'succeeded')))
function retry(path,batch=plan(),j=0,rows=routes(path)){
  const inbox=copy([...rows,...(batch?jobs(batch):[])])
  const i=inbox[batch?rows.length+j:j]
  i.status='failed'
  const done=inbox.filter(i=>i.status!=='queued')
  const before={inbox,receipts:[...path.map(msgReceipt),...(batch?[planReceipt]:[])],
    claims:done.map(grant),results:done.map(i=>({claimId:grant(i).claimId,status:i.status}))}
  const attempt={...i,deliveryId:'redo',status:'queued',retryOf:i.deliveryId}
  return {...pin(path),...(batch?{batch}:{}),retry:{state,actor:'owner',warningShown:true,before,
    current:i.recipient,attempt,notification:out('redo'),automation:meter('retry',1),
    receipt:receipt(owner,'manual',{kind:'retry',deliveryId:'redo'}),
    args:{groupId,requestId:'manual',deliveryId:i.deliveryId,sideEffectsAcknowledged:true}}}
}
function local(label,{retry:r}){
  const {before,receipt,attempt,automation}=r
  check(label+' before',before,true,'UniqueRows')
  check(label+' after',{...before,receipts:[...before.receipts,receipt],inbox:[...before.inbox,attempt]},true,'UniqueRows')
  check(label+' precondition',{state,groupId,automation,operation:'retry'},true,'WorkPrecondition')
  check(label+' local',r,label!=='job1 chain','RetryCommit')
}
const single=[root(pub())],privateA=[root(dm(A))]
for(const [label,path,ok] of [['multi-hop',history,true],['no mentions',single,true],['private A',privateA,true],
  ['private B',[root(dm(B))],false],['public B',[root(pub(B))],false],['public A',[root(pub(A))],true]]){
  check(label+' dispatch',dispatch(path),ok)
  for(const op of ['wake','claim','recover'])check(label+' '+op,consume(path,op),ok)
  check(label+' retry',retry(path),ok)
}
for(const s of ['paused','pending_rebind','deleted']){
  for(const [op,x] of Object.entries({dispatch:dispatch(history),retry:retry(history),wake:consume(history,'wake'),
    claim:consume(history,'claim'),recover:consume(history,'recover')})){
    (x.automatic??x.retry??x.read?.access??x).state=s
    check(s+' '+op,x,op==='recover'&&s!=='deleted')
  }
}
for(const key of ['chainId','groupId'])for(const m of history){
  const x=retry(history)
  x.retry.before.inbox.find(i=>i.source.messageId===m.messageId)[key]='elsewhere'
  check('row '+m.messageId+' wrong '+key,x,false)
}
for(const [label,edit] of Object.entries({
  'wrong root':x=>x.humanRootMessageId='via',
  'session root':x=>x.path.shift(),
  'branch break':x=>x.path[2].parentMessageId='start',
  'stale worker':x=>x.retry.current.bindingId='B2',
  'old admin':x=>x.batch.admin.bindingId='A0',
  'nonowner retry':x=>x.retry.actor='member',
  'wrong intermediate recipient':x=>{x.retry.before.inbox[1].recipient=B;x.retry.before.claims[1].key.recipient=B},
  'unrelated chain':x=>{const m={...root(pub(C)),messageId:'else',requestId:'other',chainId:'other'}
    x.retry.before.receipts.push(msgReceipt(m)); x.retry.before.inbox.push({...item('other',C,{messageId:'else'}),chainId:'other'})}
})){
  const x=copy(retry(history));edit(x);check(label,x,label==='unrelated chain')
}
for(const [label,edit] of Object.entries({
  'partial notification':a=>a.commit.outbox.pop(),'partial inbox':a=>a.commit.inbox.pop(),
  'stale second target':a=>a.current.members[1].bindingId='C2','ordinary caller':a=>a.caller=B,
  'missing policy':a=>delete a.automation.policy,'undercharge':a=>a.automation.deliveryCount=1,
  'early wake':a=>a.commit.outbox[0].attempts=1
})){
  const x=copy(dispatch(privateA)); edit(x.automatic); check(label,x,false)
}
for(const op of ['claim','recover']){
  const x=copy(consume(privateA,op))
  x.read.access.current.bindingId='B2';check(op+' rejoin',x,false)
  x.read.access.current=B;x.read.output.value.work.message=privateA[0];check(op+' private trigger disclosed',x,false)
}
const payload={kind:'tombstone',state:'deleted',version:'0.4',groupId,revision:9,canonical:{executionHostId:'host',directoryId:'dir'}}
const transition={event:'group_deleted',actor:'owner',from:'pending_rebind',to:'deleted',explicit:true,
  signedTombstone:{input:{algorithm:'fixture',keyId:'fixture',payload},signature:'fixture'},
  hostTombstoneCommitted:true,revokeAll:true,deleteSessions:false,deleteMemberMemory:false,cleanup:'pending'}
for(const delta of [{},{revision:8},{groupId:'else'},{transition:{...transition,deleteMemberMemory:true}},
  {transition:{...transition,hostTombstoneCommitted:false}},{transition:{...transition,from:'deleted'}}])
  check('tombstone '+JSON.stringify(Object.keys(delta)),{groupId,revision:9,transition,...delta},!Object.keys(delta).length,'LifecycleEvent')
for(const field of ['members','messages','memory','location','private']){
  const identity={role:'none',state,reason:'no_binding',evidence:'file_only',[field]:[]}
  check('extra '+field,{ok:true,value:[{groupId,identity}]},false,'SelfCheckOutput')
}
// Compare the cardinality of the same two original deliveries at creation and retry.
function ownerCommit(path,rows){
  const [message]=path,{scope,body,requestId}=message
  const inbox=rows.map(i=>({...i,status:'queued'}))
  return {state,current,request:{caller:owner,args:{groupId,scope,body,requestId}},
    commit:{message,inbox,receipt:msgReceipt(message),budget:meter('claim').charge.before,outbox:inbox.map(i=>out(i.deliveryId))}}
}
const both=[root(pub(A,B))],two=routes(both).map(i=>({...i,status:'failed'}))
for(const [p,rows,ok] of [[both,two,true],[single,routes(single),true],[single,two,false]]){
  const label='mentions='+JSON.stringify(p[0].scope.mentions)+' rows='+rows.length
  check(label,ownerCommit(p,rows),ok,'OwnerCommit')
  for(let j=0;j<rows.length;j++){
    const x=retry(p,null,j,rows)
    if(!ok)local(label+' index='+j,x)
    check(label+' retry '+rows[j].recipient.sessionId,x,ok)
  }
}
// A single frozen batch must have had one live binding per session at commit.
for(const p of [B,person('B','B2')]){
  const batch=plan(p),ok=p===B,label='B1 + '+p.bindingId
  check(label+' dispatch',dispatch(privateA,batch),ok)
  for(const j of [0,1]){
    for(const op of ['wake','claim','recover'])check(label+' task '+j+' '+op,consume(privateA,op,batch,j),ok)
    const x=retry(privateA,batch,j)
    if(!ok)local(label+' index='+j,x)
    check(label+' task '+j+' retry',x,ok)
  }
}
// Keep the persisted plan and job0 intact. Mutate only a supplied original.
for(const [label,edit] of Object.entries({
  'job1 binding':r=>r.inbox.at(-1).recipient.bindingId='C2',
  'job1 recipient':r=>r.inbox.at(-1).recipient=B,
  'job1 task':r=>r.inbox.at(-1).source.taskId='ghost',
  'job1 chain':r=>r.inbox.at(-1).chainId='other',
  'extra job0 recipient':r=>r.inbox.push(item('extra',C,{batchId,taskId:'t0'}))
})){
  const x=copy(retry(history));edit(x.retry.before)
  local(label,x);check(label,x,false)
}
console.log('R4 checks',n,'mismatches',bad)
process.exitCode=Number(bad>0)

