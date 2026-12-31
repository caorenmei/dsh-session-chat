// Run with Node from repository root. Synthetic counters only, no product defaults.
import {is} from '../../packages/contracts/index.js'
let count=0, failures=0
function check(name,label,value,expected=false){
 const actual=is(name,JSON.parse(JSON.stringify(value)))
 console.log(++count,name,label,'expected',expected,'actual',actual,actual===expected?'OK':'MISMATCH')
 if(actual!==expected) failures++
}
const owner={kind:'owner'}, agent={kind:'session',sessionId:'s'}, caller={sessionId:'s',bindingId:'b'}, admin={sessionId:'a',bindingId:'ba'}
const current={admin,members:[caller]}, groupId='g', chainId='h', state='active'
const policy={hops:20,deliveries:20,rate:20,quota:20,windowDurationMs:10,quotaUnit:'fixture',costs:{reply:1,retry:1,dispatch:1,wake:1,claim:1}}
function charge(operation,n,root='m'){
 const counter=used=>({used,limit:20})
 const before={chainId,humanRootMessageId:root,windowStartMs:0,windowDurationMs:10,hops:counter(0),deliveries:counter(1),rate:counter(2),quota:counter(2)}
 const after={...before,hops:counter(+['reply','dispatch'].includes(operation)),deliveries:counter(1+n),rate:counter(3),quota:counter(3)}
 return {operation,deliveryCount:n,policy,nowMs:9,charge:{before,after}}
}
const receipt=(sender,requestId,committed)=>({key:{sender,requestId},contentDigest:'fixture',committed})
const out=deliveryId=>({wake:{deliveryId,hint:'claim'},outboxId:'o'+deliveryId,status:'pending',attempts:0})
const orig=receipt(owner,'root',{kind:'message',messageId:'m'})
const row={groupId,chainId,deliveryId:'d',recipient:caller,source:{messageId:'m'},memory:{},status:'queued'}
const scope={visibility:'private',recipient:agent}, pub={visibility:'public',mentions:['s']}
const args={groupId,scope,requestId:'root',body:'hello'}
const parent={...args,chainId,messageId:'m',sender:owner}
const human={state,current,request:{caller:owner,args},commit:{message:parent,receipt:orig,budget:charge('reply',0).charge.before,inbox:[row],outbox:[out('d')]}}
check('OwnerCommit','single',human,true)
check('OwnerCommit','agent caller',{...human,request:{caller:agent,args}})
check('OwnerCommit','stale binding',{...human,current:{admin,members:[{...caller,bindingId:'new'}]}})
for(const targets of [[admin],[caller,admin]]){
 const inbox=targets.map((recipient,j)=>({...row,recipient,deliveryId:'d'+j}))
 check('OwnerCommit','wrong/extra '+targets.length,{...human,commit:{...human.commit,inbox,outbox:inbox.map(i=>out(i.deliveryId))}})
}
function response(publicly,root='m'){
 const automation=charge('reply',+publicly,root)
 const args={groupId,requestId:'answer',body:'reply',parentMessageId:'m'}
 const reply={args,parent,original:{...row,status:'claimed'}}
 if(publicly){delete reply.original;reply.parent={...parent,scope:pub};args.mentions=['a']}
 const message={...args,messageId:'ans',chainId,sender:agent,scope:publicly?{visibility:'public',mentions:['a']}:{visibility:'private',recipient:owner}}
 delete message.mentions
 return {state,current,caller,reply,automation,commit:{message,budget:automation.charge.after,receipt:receipt(agent,'answer',{kind:'message',messageId:'ans'}),
 inbox:publicly?[{...row,recipient:admin,deliveryId:'d2',source:{messageId:'ans'}}]:[],outbox:publicly?[out('d2')]:[]}}
}
const priv=response(false)
check('AutomaticCommit','private',priv,true)
for(const [label,delta] of Object.entries({missing:{original:undefined},binding:{original:{...row,recipient:{...caller,bindingId:'new'}}},endpoint:{parent:{...parent,scope:{...scope,recipient:{...agent,sessionId:'a'}}}},thread:{parent:{...parent,parentMessageId:'prev'}},visibility:{parent:{...parent,scope:pub}},mentions:{args:{...priv.reply.args,mentions:[]}},source:{original:{...row,source:{messageId:'other'}}}}))
 check('AutomaticCommit',label,{...priv,reply:{...priv.reply,...delta}})
check('AutomaticCommit','private root mismatch',response(false,'other'))
check('AutomaticCommit','public control',response(true),true)
check('AutomaticCommit','public owner m but root other',response(true,'other'))
check('AutomaticCommit','public new agent answer itself as root',response(true,'ans'))
for(const root of ['m','earlier']){
 const x=response(true,root)
 x.reply.parent={...x.reply.parent,sender:agent,parentMessageId:'earlier'}
 check('AutomaticCommit','agent parent m root '+root,x,root==='earlier')
}
const grant={claimId:'c',key:{deliveryId:'d',recipient:caller}}
function retry(status='failed',root='m'){
 const before={receipts:[orig],claims:[grant],results:[{claimId:'c',status}],inbox:[{...row,status}]}
 return {state,before,actor:'owner',current:caller,warningShown:true,args:{groupId,requestId:'retry',deliveryId:'d',sideEffectsAcknowledged:true},
 attempt:{...row,retryOf:'d',deliveryId:'n'},notification:out('n'),receipt:receipt(owner,'retry',{kind:'retry',deliveryId:'n'}),automation:charge('retry',1,root)}
}
for(const s of ['failed','unknown','succeeded'])check('RetryCommit',s,retry(s),s!=='succeeded')
check('RetryCommit','owner message m but root other',retry('failed','other'))
const r=retry(), before=r.before
for(const [label,delta] of Object.entries({warning:{warningShown:false},actor:{actor:'member'},rejoin:{current:{...caller,bindingId:'new'}},chain:{attempt:{...r.attempt,chainId:'new'}},source:{before:{...before,receipts:[]}},pending:{state:'pending_rebind'},duplicate:{args:{...r.args,requestId:'root'},receipt:{...r.receipt,key:orig.key}}}))
 check('RetryCommit',label,{...r,...delta})
const snap={...before,inbox:[...before.inbox,r.attempt],receipts:[orig,r.receipt]}
check('UniqueRows','retry',snap,true)
for(const receipts of [[orig],[...snap.receipts,receipt(owner,'again',r.receipt.committed)],[orig,receipt(owner,'retry',{kind:'retry',deliveryId:'missing'})]])
 check('UniqueRows','missing/duplicate/dangling '+receipts.length,{...snap,receipts})
check('UniqueRows','cycle',{inbox:[{...before.inbox[0],retryOf:'n'},{...r.attempt,status:'failed'}],receipts:[r.receipt,receipt(owner,'back',{kind:'retry',deliveryId:'d'})],claims:[grant,{claimId:'c2',key:{deliveryId:'n',recipient:caller}}],results:[...before.results,{claimId:'c2',status:'failed'}]})
for(const operation of Object.keys(policy.costs)){
 const automation=charge(operation,+['dispatch','retry'].includes(operation))
 const work={groupId,state,operation,automation}
 check('WorkPrecondition',operation,work,true)
 for(const [label,delta] of Object.entries({missing:{policy:undefined},expired:{nowMs:10},undercharge:{policy:{...policy,costs:{...policy.costs,[operation]:2}}}}))
  check('WorkPrecondition',operation+' '+label,{...work,automation:{...automation,...delta}})
 for(const state of ['paused','pending_rebind'])check('WorkPrecondition',operation+' '+state,{...work,state})
}
const first={operation:'claim',state,grant,caller,current:caller,item:row,automation:charge('claim',0)}
const read=(access,message)=>({access,output:{ok:true,value:{claimId:'c',access:access.operation==='claim'?'first':'recovered',work:{message}}}})
check('ClaimRead','first',read(first,parent),true)
check('ClaimRead','wrong endpoint',read(first,{...parent,scope:{...scope,recipient:{...agent,sessionId:'a'}}}))
check('ClaimAccess','removed first',{...first,current:{...caller,bindingId:'new'}})
for(const state of ['paused','pending_rebind']){
 check('ClaimAccess','first '+state,{...first,state})
 const access={state,grant,caller,current:caller,item:{...row,status:'claimed'},operation:'recover_claim',existingClaimId:'c',followOn:false}
 check('ClaimRead','recover '+state,read(access,parent),true)
 for(const operation of ['recover_claim','submit_result']){
  const x={...access,operation}
  check('ClaimAccess',operation+' '+state,x,true)
  for(const [k,v] of Object.entries({existingClaimId:'new',current:{...caller,bindingId:'new'},followOn:true,state:'deleted',item:before.inbox[0]}))
   check('ClaimAccess',operation+' '+state+' wrong '+k,{...x,[k]:v})
 }
}
const stored={operation:'send',args}
const replay={stored,incoming:stored,existing:orig,key:orig.key,contentDigest:orig.contentDigest,outcome:'reuse'}
check('RequestReplay','reordered',{...replay,incoming:{args,operation:'send'}},true)
for(const incoming of [{operation:'send',args:{...args,body:'hello '}},{operation:'retry',args:{...r.args,requestId:'root'}}]){
 check('RequestReplay','equal digest different '+incoming.operation,{...replay,incoming})
 check('RequestReplay','conflict '+incoming.operation,{...replay,incoming,outcome:'IDEMPOTENCY_CONFLICT'},true)
}
for(const groupRevision of [undefined,null,'empty-revision',''])check('MemoryVersions',String(groupRevision),{groupRevision},groupRevision!=='')
for(const before of ['pending','complete'])for(const after of ['pending','complete'])
 check('CleanupUpdate',before+' to '+after,{before,after,groupId,state:'deleted',revision:4},before==='pending'||after==='complete')
const canonical={directoryId:'D',executionHostId:'H'}
const candidate={sessionId:'s',createdAtMs:1,location:canonical,identity:{role:'member',evidence:'file_and_host_verified',state}}
const selection={view:'ordinary_member',sessionId:'s'}
const view={groupId,canonical,selection}
for(const state of ['paused','pending_rebind'])check('DefaultSelection',state,{...view,candidates:[{...candidate,identity:{...candidate.identity,state}}]},true)
const none={role:'none',reason:'removed',state,evidence:'file_only'}
for(const delta of [{identity:none},{identity:{...none,reason:'archived'}},{identity:{role:'unknown',state:'unknown',reason:'missing_key',evidence:'unknown'}},{location:{...canonical,executionHostId:'else'}}]){
 const other={...candidate,createdAtMs:2,sessionId:'other',...delta}
 check('DefaultSelection','skip '+JSON.stringify(delta),{...view,candidates:[candidate,other]},true)
 check('DefaultSelection','wrong newer',{...view,candidates:[candidate,other],selection:{...selection,sessionId:'other'}})
}
check('DefaultSelection','mixed ineligible',{...view,candidates:[candidate,{...candidate,sessionId:'other',identity:{...none,state:'paused'}}]})
const entry={groupId,messageId:'m',body:'hi',sender:owner,...pub}
check('PublicRoomEntry','human',entry,true)
for(const parentMessageId of [undefined,'m','prior'])check('PublicRoomEntry','session '+parentMessageId,{...entry,sender:agent,parentMessageId},parentMessageId==='prior')
const controls=Array.from({length:160},(_,i)=>i).filter(i=>i<32||i>=127)
for(const name of ['Identifier','SessionId','BindingId','ChainId','IdempotencyKey']){
 const accepted=controls.filter(i=>is(name,'x'+String.fromCharCode(i)+'y'))
 console.log(name,'of',controls.length,'controls accepted',accepted)
 failures+=accepted.length
}
const wrongFirst={...first,automation:charge('claim',0,'other')}
check('WorkPrecondition','claim shape only',{groupId,state,operation:'claim',automation:wrongFirst.automation},true)
check('ClaimAccess','claim route only',wrongFirst,true)
check('ClaimRead','first private owner m but root other',read(wrongFirst,parent))
check('ClaimRead','first public agent m as human root',read(first,{...parent,scope:pub,sender:agent,parentMessageId:'earlier'}))
for(const [operation,x] of [['reply',response(true,'ans')],['retry',retry('failed','other')]]){
 check('WorkPrecondition',operation+' policy only',{groupId,state,operation,automation:x.automation},true)
 if(x.commit)check('Commit','reply rows only',x.commit,true)
 else check('UniqueRows','retry before only',x.before,true)
}
console.log('Mismatches',failures)
process.exitCode=Number(failures>0)
