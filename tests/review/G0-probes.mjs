// Observational probes. "true" means the guard accepted this supplied JSON.
import { is } from '../../packages/contracts/index.js'
function probe(label,name,value) {
  console.log(label,name,is(name,JSON.parse(JSON.stringify(value))))
}
const groupId='g', requestId='r', chainId='h', messageId='m'
const sender={kind:'session',sessionId:'s1'}
const owner={kind:'owner'}, recipient={sessionId:'s2',bindingId:'b'}
const scope={visibility:'private',recipient:{kind:'session',sessionId:'s2'}}
const message={groupId,messageId,requestId,chainId,sender,scope,parentMessageId:'root',body:'fixture'}
const counter={used:1,limit:5}
const budget={chainId,humanRootMessageId:'root',hops:counter,rate:counter,quota:counter,deliveries:counter,windowStartMs:0,windowDurationMs:10}
const receipt={key:{sender,requestId},contentDigest:'fixture',committed:{kind:'message',messageId}}
const row={groupId,deliveryId:'d',source:{messageId},chainId,recipient,status:'queued',memory:{}}
const outbox=[{outboxId:'o',wake:{deliveryId:'d',hint:'claim'},attempts:0,status:'pending'}]
const commit={message,budget,receipt,inbox:[row],outbox}
probe('P1 session private reply to another session','Commit',commit)
probe('P2 session private reply to owner (control)','Commit',{...commit,message:{...message,scope:{...scope,recipient:owner}},inbox:[],outbox:[]})
probe('P3 session reply with no parent (control)','Message',{...message,parentMessageId:undefined})
probe('P4 session root in room','PublicRoomEntry',{groupId,messageId,sender,mentions:[],visibility:'public',body:'fixture'})
const prior={...row,status:'failed'}, retry={...row,deliveryId:'d2',retryOf:'d'}
const original={...receipt,key:{sender:owner,requestId}}
const snapshot={receipts:[original,{key:{sender:owner,requestId:'r2'},contentDigest:'retry',committed:{kind:'retry',deliveryId:'d2'}}],
 claims:[{key:{deliveryId:'d',recipient},claimId:'c'}],results:[{claimId:'c',status:'failed'}]}
for (const [label,delta] of Object.entries({'R0 control':{},'R1 switched binding':{recipient:{...recipient,bindingId:'new'}},'R2 switched chain':{chainId:'other'},'R3 switched session (control)':{recipient:{...recipient,sessionId:'other'}}}))
  probe(label,'UniqueRows',{...snapshot,inbox:[prior,{...retry,...delta}]})
probe('R4 retry receipt points at original','UniqueRows',{...snapshot,inbox:[prior,retry],receipts:[original,{...snapshot.receipts[1],committed:{kind:'retry',deliveryId:'d'}}]})
const location={directoryId:'D',executionHostId:'H'}
const candidate=(sessionId,state,createdAtMs)=>({sessionId,location,createdAtMs,identity:{role:'member',state,evidence:'file_and_host_verified'}})
probe('U1 mixed active and pending for one group','DefaultSelection',{groupId,canonical:location,candidates:[candidate('s1','active',1),candidate('s2','pending_rebind',2)],selection:{view:'ordinary_member',sessionId:'s2'}})
probe('A1 lookup only, session requesting owner operation','AuthorizationRequest',{groupId,operation:'delete_group',caller:{...sender,location}})
probe('A2 session delete command (control)','LifecycleCommand',{groupId,action:'delete_group',actor:'member'})
probe('I1 embedded C1 control','Identifier','x\u0085y')
