// Run from the repo root. All IDs, prices and counters are fixtures.
import {is} from '../../packages/contracts/index.js'
let n=0, failures=0
const test=(label,data,expected=true,name='HostChain')=>{
  const actual=is(name,JSON.parse(JSON.stringify(data)))
  console.log(++n,name,label,'expected',expected,'actual',actual,expected===actual?'OK':'MISMATCH')
  failures+=Number(expected!==actual)
}
const base={groupId:'g',chainId:'H'}, state='active', owner={kind:'owner'}
const target=sessionId=>({sessionId,bindingId:'binding-'+sessionId})
const admin=target('A'), member=target('B'), worker=target('C')
const session=({sessionId})=>({kind:'session',sessionId})
const current={admin,members:[member,worker]}
const pub=t=>({visibility:'public',mentions:[t.sessionId]})
const root={...base,messageId:'root',sender:owner,requestId:'human',body:'start',scope:pub(admin)}
const dm={...root,scope:{visibility:'private',recipient:session(member)}}
const reply=(p,t,id)=>({...root,messageId:id,requestId:'key-'+id,parentMessageId:p.messageId,
  sender:session(p.scope.mentions[0]==='A'?admin:member),scope:pub(t),body:id})
const mid=reply(root,member,'mid'),leaf=reply(mid,worker,'leaf')
const pin=(...path)=>({humanRootMessageId:'root',path})
const policy={hops:50,deliveries:50,rate:50,quota:50,windowDurationMs:100,quotaUnit:'test',
  costs:{dispatch:2,retry:2,reply:2,wake:2,claim:2}}
function charge(operation,deliveryCount=0){
  const c=used=>({used,limit:50})
  const before={...policy,chainId:'H',humanRootMessageId:'root',windowStartMs:100,
    hops:c(4),deliveries:c(6),rate:c(8),quota:c(16)}
  delete before.costs
  delete before.quotaUnit
  const after={...before,hops:c(4+Number(['reply','dispatch'].includes(operation))),
    deliveries:c(6+deliveryCount),rate:c(9),quota:c(18)}
  return {operation,deliveryCount,policy,charge:{before,after},nowMs:110}
}
const source={batchId:'batch',taskId:'task'}
const batch={...base,batchId:'batch',admin,requestId:'plan',instruction:'plan',
  tasks:[{taskId:'task',deliveryId:'job',instruction:'part',recipient:worker}]}
const receipt=x=>({key:{sender:x.sender??session(x.admin),requestId:x.requestId},contentDigest:'test',
  committed:x.messageId?{kind:'message',messageId:x.messageId}:{kind:'dispatch',batchId:x.batchId}})
const row=(m,recipient,status='queued')=>({...base,recipient,status,memory:{},
  deliveryId:m.messageId?'d-'+m.messageId:'job',source:m.messageId?{messageId:m.messageId}:source})
const notify=deliveryId=>({outboxId:'o-'+deliveryId,wake:{deliveryId,hint:'claim'},attempts:0,status:'pending'})
function automatic(path,caller,message){
  const automation=charge(message?'reply':'dispatch',1), item=row(message??batch,message?member:worker)
  const commit={budget:automation.charge.after,receipt:receipt(message??batch),inbox:[item],
    outbox:[notify(item.deliveryId)],...(message?{message}:{batch})}
  const x={state,caller,current,automation,commit}
  if(message) x.reply={parent:path.at(-1),args:{groupId:'g',requestId:message.requestId,
    parentMessageId:message.parentMessageId,body:message.body,mentions:message.scope.mentions}}
  return {...pin(...path),automatic:x}
}
const direct=automatic([root],admin,mid)
const multi=automatic([root,mid],member,reply(mid,member,'next'))
const dispatch=automatic([root],admin)
const grant=i=>({claimId:'c-'+i.deliveryId,key:{recipient:i.recipient,deliveryId:i.deliveryId}})
function retry(path,task=false){
  const m=task?batch:path.at(-1),prior=row(m,worker,'failed'), g=grant(prior)
  const attempt={...prior,status:'queued',deliveryId:'again',retryOf:prior.deliveryId}
  const before={receipts:[...path,...(task?[batch]:[])].map(receipt),inbox:[prior],
    claims:[g],results:[{claimId:g.claimId,status:'failed'}]}
  for(const p of task?path:path.slice(0,-1)){
    const i=row(p,target(p.scope.mentions[0]),'succeeded')
    before.inbox.push(i)
    before.claims.push(grant(i))
    before.results.push({claimId:grant(i).claimId,status:'succeeded'})
  }
  return {...pin(...path),...(task?{batch}:{}),retry:{state,actor:'owner',current:worker,before,
    attempt,warningShown:true,args:{groupId:'g',requestId:'redo',deliveryId:prior.deliveryId,sideEffectsAcknowledged:true},
    receipt:{key:{sender:owner,requestId:'redo'},committed:{kind:'retry',deliveryId:'again'},contentDigest:'test'},
    notification:notify('again'),automation:charge('retry',1)}}
}
function consume(path,op,t,task=false){
  const m=path.at(-1), original=row(task?batch:m,t,op==='recover'?'claimed':'queued')
  const x={...pin(...path),original,...(task?{batch}:{})}
  if(op==='wake')return {...x,state,item:original,wake:notify(original.deliveryId).wake,automation:charge('wake')}
  const g=grant(original),claimId=g.claimId
  const access={item:original,grant:g,caller:t,current:t,...(op==='recover'?
    {operation:'recover_claim',existingClaimId:claimId,followOn:false,state:'pending_rebind'}:
    {operation:'claim',state,automation:charge('claim')})}
  const work=task?{taskId:'task',instruction:'part'}:{message:m}
  return {...x,read:{access,output:{ok:true,value:{claimId,access:op==='recover'?'recovered':'first',work}}}}
}
const history=[root,mid,leaf], retryLeaf=retry(history), retryJob=retry([root],true)
const cases={direct,multi,dispatch,retryLeaf,retryJob}
for(const op of ['claim','recover','wake']){
  cases['task-'+op]=consume([root],op,worker,true)
  cases['private-'+op]=consume([dm],op,member)
  cases['session-'+op]=consume(history,op,worker)
}
for(const [label,x] of Object.entries(cases)){
  test(label,x)
  test(label+' missing path',{...x,path:undefined},false)
  test(label+' missing pin',{...x,humanRootMessageId:undefined},false)
  test(label+' agent as root',{...x,humanRootMessageId:'mid',path:[mid,...x.path.slice(1)]},false)
  const y=JSON.parse(JSON.stringify(x)), action=y.automatic??y.retry??y.read?.access??y
  if(action.automation){
    for(const b of Object.values(action.automation.charge))b.humanRootMessageId='other'
    if(y.automatic)action.commit.budget.humanRootMessageId='other'
    test(label+' wrong charged root',y,false)
    const z=structuredClone(x)
    delete (z.automatic??z.retry??z.read?.access??z).automation.policy
    test(label+' no policy',z,false)
  }else test(label+' recovery wrong pin',{...x,humanRootMessageId:'other'},false)
  if(x.batch)test(label+' no batch',{...x,batch:undefined},false)
}
test('broken link',{...multi,path:[root,{...mid,parentMessageId:'missing'}]},false)
test('unselected private recipient',consume([dm],'claim',worker),false)
test('model asserts root',{groupId:'g',requestId:'plan',instruction:'plan',...pin(root)},false,'DispatchInput')
for(const x of [retryLeaf,retryJob]){
  const y=structuredClone(x)
  y.retry.before.receipts.at(-1).key.requestId='different'
  test('source key disagreement',y,false)
}
for(const m of [root,mid,leaf]){
  const x=structuredClone(retryLeaf)
  x.retry.before.inbox.find(i=>i.source.messageId===m.messageId).chainId='other'
  test('retry path vs delivery chain '+m.messageId,x,false)
}
const privateTrigger={...dispatch,path:[dm]}
test('private trigger B dispatch A',privateTrigger,false)
for(const op of ['wake','claim','recover'])
  test('private trigger B batch A '+op,consume([dm],op,worker,true),false)
const privateRetry=structuredClone(retryJob)
privateRetry.path=[dm]
privateRetry.retry.before.inbox[1].recipient=member
privateRetry.retry.before.claims[1].key.recipient=member
test('private trigger B batch A retry',privateRetry,false)
const mixed=structuredClone(retryLeaf)
mixed.retry.before.inbox.find(i=>i.source.messageId==='mid').chainId='other'
const {before,attempt,receipt:redo}=mixed.retry
test('mixed before',before,true,'UniqueRows')
test('mixed after',{...before,inbox:[...before.inbox,attempt],receipts:[...before.receipts,redo]},true,'UniqueRows')
test('mixed retry local',mixed.retry,true,'RetryCommit')
test('private trigger local',privateTrigger.automatic,true,'AutomaticCommit')
for(const x of [mixed.retry,privateTrigger.automatic]){
  const {automation}=x
  test(automation.operation+' precondition',{state,groupId:'g',operation:automation.operation,automation},true,'WorkPrecondition')
}
const unrelated=structuredClone(retryLeaf)
unrelated.retry.before.inbox.push({...row(root,admin),deliveryId:'different',source:{messageId:'elsewhere'},chainId:'other'})
unrelated.retry.before.receipts.push(receipt({...root,requestId:'elsewhere',messageId:'elsewhere'}))
test('unrelated chain in snapshot',unrelated)
test('dispatch empty mentions admin',{...dispatch,path:[{...root,scope:{visibility:'public',mentions:[]}}]})
test('valid private root B',{state,current,request:{caller:owner,args:{groupId:'g',requestId:dm.requestId,
  scope:dm.scope,body:dm.body}},commit:{message:dm,receipt:receipt(dm),budget:charge('claim').charge.before,
  inbox:[row(dm,member)],outbox:[notify('d-root')]}},true,'OwnerCommit')
console.log('R3 checks',n,'mismatches',failures)
process.exitCode=Number(failures!==0)
