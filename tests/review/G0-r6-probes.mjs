// Run from the repository root with node tests/review/G0-r6-probes.mjs
import {is} from '../../packages/contracts/index.js'
const decoded=x=>JSON.parse(JSON.stringify(x))
let count=0, mismatches=0
function check(name,data,expected=true,guard='HostChain'){
  const actual=is(guard,decoded(data))
  console.log(++count,guard,name,'expected',expected,'actual',actual)
  if(expected!==actual) mismatches++
}
const common={groupId:'lab',chainId:'thread'}
const owner={kind:'owner'}, admin={sessionId:'lead',bindingId:'lead-1'}
const worker={sessionId:'writer',bindingId:'writer-2'}
const author=({sessionId})=>({kind:'session',sessionId})
const root={...common,sender:owner,messageId:'start',requestId:'q',body:'draft',
  scope:{visibility:'private',recipient:author(worker)}}
const receipt=(sender,requestId,committed)=>({key:{sender,requestId},committed,contentDigest:'sample'})
const sent=receipt(owner,'q',{kind:'message',messageId:'start'})
const pin={humanRootMessageId:'start',path:[root]}
const row={...common,deliveryId:'initial',recipient:worker,source:{messageId:'start'},
  status:'claimed',memory:{memberRevision:null,groupRevision:'v1'}}
const grant=({deliveryId,recipient},claimId)=>({claimId,key:{deliveryId,recipient}})
const saved=grant(row,'first-id')
const snapshot={inbox:[row],claims:[saved],receipts:[sent],results:[]}
function meter(operation){
  const policy={quota:10,rate:10,hops:10,deliveries:10,quotaUnit:'sample',windowDurationMs:60,
    costs:{reply:1,claim:1,dispatch:1,retry:1,wake:1}}
  const c=used=>({limit:10,used})
  const budget=n=>({chainId:'thread',humanRootMessageId:'start',windowStartMs:0,windowDurationMs:60,
    hops:c(operation==='reply'?n:1),deliveries:c(operation==='reply'?1:3),quota:c(3+n),rate:c(3+n)})
  return {operation,policy,deliveryCount:0,nowMs:17,charge:{before:budget(0),after:budget(1)}}
}
const args={groupId:'lab',requestId:'answer',parentMessageId:'start',body:'ready'}
const automation=meter('reply')
const message={...common,...args,messageId:'response',sender:author(worker),scope:{visibility:'private',recipient:owner}}
const commit={message,receipt:receipt(message.sender,'answer',{kind:'message',messageId:'response'}),
  budget:automation.charge.after,inbox:[],outbox:[]}
const dm={...pin,before:snapshot,automatic:{caller:worker,state:'active',current:{admin,members:[worker]},
  reply:{original:row,parent:root,args},automation,commit}}
check('stored DM',snapshot,true,'UniqueRows')
check('owner reply with reordered memory keys',{...dm,automatic:{...dm.automatic,reply:{...dm.automatic.reply,
  original:{...row,memory:{groupRevision:'v1',memberRevision:null}}}}})
for(const [label,delta] of Object.entries({id:{deliveryId:'different'},memory:{memory:{groupRevision:'v1'}},
  status:{status:'queued'},binding:{recipient:{...worker,bindingId:'writer-3'}}})){
  const x=decoded(dm), a=x.automatic
  Object.assign(a.reply.original,delta)
  if(delta.recipient) a.caller=a.current.members[0]=delta.recipient
  check(label+' locally consistent',a,true,'AutomaticCommit')
  check(label+' conflicts with stored DM',x,false)
}
function recovery(context,item,id,state,work){
  return {...context,read:{access:{item,caller:worker,current:worker,grant:grant(item,id),state,
    existingClaimId:id,operation:'recover_claim',followOn:false},
    output:{ok:true,value:{work,access:'recovered',claimId:id}}}}
}
const dmRead=recovery({...pin,before:snapshot,original:row},row,'first-id','paused',{message:root})
check('paused DM read',dmRead)
const wrong=decoded(dmRead)
wrong.read.access.grant.claimId=wrong.read.access.existingClaimId=wrong.read.output.value.claimId='other'
check('replacement locally consistent',wrong.read,true,'ClaimRead')
check('replacement not stored',wrong,false)

const path=[{...root,scope:{visibility:'public',mentions:['lead']}}]
const trigger={...row,recipient:admin,status:'succeeded'}
const work={taskId:'part',instruction:'draft one section'}
const batch={...common,batchId:'plan',instruction:'divide',admin,requestId:'split',
  tasks:[{...work,recipient:worker,deliveryId:'job'}]}
const original={...row,source:{batchId:'plan',taskId:'part'},deliveryId:'job',status:'unknown'}
const item={...original,retryOf:'job',deliveryId:'redo',status:'claimed',memory:{groupRevision:'v2'}}
const before={inbox:[trigger,original,item],claims:[grant(trigger,'lead-id'),grant(original,'old'),grant(item,'live')],
  results:[{claimId:'lead-id',status:'succeeded'},{claimId:'old',status:'unknown'}],
  receipts:[sent,receipt(author(admin),'split',{kind:'dispatch',batchId:'plan'}),
    receipt(owner,'manual',{kind:'retry',deliveryId:'redo'})]}
const context={...pin,path,batch,original,before}
check('batch retry snapshot',before,true,'UniqueRows')
for(const id of ['live','old','lead-id','unused']){
  const x=recovery(context,item,id,'pending_rebind',work)
  check('retry recovery '+id,x,id==='live')
  check('retry result '+id,{...context,result:{...x.read.access,operation:'submit_result'}},id==='live')
}
const stale=decoded(recovery(context,item,'live','paused',work))
stale.original.memory=item.memory
check('original must keep its own memory version',stale,false)
const done=decoded(recovery(context,item,'live','active',work))
done.before.inbox[2].status='succeeded'
done.before.results.push({claimId:'live',status:'succeeded'})
check('completed retry snapshot',done.before,true,'UniqueRows')
check('no recovery after terminal result',done,false)
const queued=decoded(context)
queued.before.inbox[2].status='queued'
queued.before.claims.pop()
for(const claimId of ['old','fresh']){
  const item=queued.before.inbox[2]
  check('first claim on retry '+claimId,{...queued,read:{
    access:{item,caller:worker,current:worker,grant:grant(item,claimId),operation:'claim',state:'active',automation:meter('claim')},
    output:{ok:true,value:{work,access:'first',claimId}}}},claimId==='fresh')
}
console.log('R6 checks',count,'mismatches',mismatches)
process.exitCode=Number(mismatches>0)
