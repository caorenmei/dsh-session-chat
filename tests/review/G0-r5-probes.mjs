// node tests/review/G0-r5-probes.mjs (repository root, synthetic decoded records)
import {is} from '../../packages/contracts/index.js'
let checks=0, failures=0
function test(label, data, expected=true, guard='HostChain'){
  const actual=is(guard,JSON.parse(JSON.stringify(data)))
  console.log(++checks,guard,label,'expected',expected,'actual',actual,actual===expected?'OK':'MISMATCH')
  failures+=Number(actual!==expected)
}
const base={groupId:'g',chainId:'c'}, owner={kind:'owner'}
const endpoint=s=>({sessionId:s,bindingId:s+'1'})
const A=endpoint('a'), B=endpoint('b'), C=endpoint('c')
const session=p=>({kind:'session',sessionId:p.sessionId})
const root={...base,messageId:'m',requestId:'q',sender:owner,body:'note',
  scope:{visibility:'private',recipient:session(B)}}
const pin={humanRootMessageId:'m',path:[root]}
const receipt={key:{sender:owner,requestId:'q'},contentDigest:'digest',committed:{kind:'message',messageId:'m'}}
const original={...base,deliveryId:'d',recipient:B,source:{messageId:'m'},memory:{},status:'claimed'}
const grant={claimId:'saved',key:{deliveryId:'d',recipient:B}}
const before={receipts:[receipt],inbox:[original],claims:[grant],results:[]}
function recovery(state,id){
  const access={state,operation:'recover_claim',existingClaimId:id,followOn:false,caller:B,current:B,
    item:original,grant:{...grant,claimId:id}}
  const output={ok:true,value:{claimId:id,access:'recovered',work:{message:root}}}
  return {...pin,before,original,read:{access,output}}
}
test('stored DM snapshot',before,true,'UniqueRows')
for(const state of ['paused','pending_rebind']){
  for(const id of ['saved','replacement']){
    const x=recovery(state,id)
    test(state+' result '+id,{...pin,before,original,result:{...x.read.access,operation:'submit_result'}},id==='saved')
    test(state+' recovery '+id,x,id==='saved')
  }
}
test('deleted recovery',recovery('deleted','saved'),false)
function meter(operation){
  const policy={rate:20,hops:20,deliveries:20,quota:20,quotaUnit:'unit',windowDurationMs:100,
    costs:{reply:1,dispatch:1,claim:1,retry:1,wake:1}}
  const counter=used=>({used,limit:20})
  const budget=k=>({chainId:'c',humanRootMessageId:'m',windowStartMs:0,windowDurationMs:100,
    hops:counter(operation==='reply'?k:1),deliveries:counter(4),rate:counter(5+k),quota:counter(5+k)})
  return {operation,policy,nowMs:50,deliveryCount:0,charge:{before:budget(0),after:budget(1)}}
}
const args={groupId:'g',parentMessageId:'m',requestId:'reply',body:'answer'}
const automation=meter('reply')
function reply(caller){
  const message={...base,...args,messageId:'answer',sender:session(caller),scope:{visibility:'private',recipient:owner}}
  const commit={message,inbox:[],outbox:[],budget:automation.charge.after,
    receipt:{key:{sender:message.sender,requestId:'reply'},contentDigest:'response',committed:{kind:'message',messageId:'answer'}}}
  return {...pin,before,automatic:{state:'active',current:{admin:A,members:[caller]},caller,automation,
    commit,reply:{parent:root,args,original}}}
}
const rejoined={...B,bindingId:'b2'}
test('DM exact original and current',reply(B))
test('DM changed current only',reply(rejoined),false)
const changed=reply(rejoined)
changed.automatic.reply.original={...original,recipient:rejoined}
test('DM d stored b1 but reply witness and current b2',changed,false)
const cancelled=reply(B)
cancelled.before={...before,inbox:[{...original,status:'cancelled'}],claims:[]}
test('DM d stored cancelled but reply witness claimed',cancelled,false)
const pub={...root,scope:{visibility:'public',mentions:[]}}
const trigger={...original,status:'queued',recipient:A}
const extra={...trigger,deliveryId:'extra',recipient:C}
const tasks=[B,C].map((recipient,i)=>({recipient,deliveryId:'job'+i,taskId:'t'+i,instruction:'do'+i}))
const batch={...base,batchId:'plan',admin:A,requestId:'split',instruction:'split',tasks}
const jobs=tasks.map(({recipient,deliveryId,taskId})=>({...trigger,recipient,deliveryId,source:{batchId:'plan',taskId}}))
const dispatch={key:{sender:session(A),requestId:'split'},committed:{kind:'dispatch',batchId:'plan'},contentDigest:'plan'}
const wake={...pin,path:[pub],state:'active',batch,item:jobs[0],original:jobs[0],automation:meter('wake'),
  wake:{deliveryId:'job0',hint:'claim'},before:{...before,claims:[],receipts:[receipt,dispatch],inbox:[trigger,...jobs]}}
test('batch wake',wake)
const two={...wake,before:{...wake.before,inbox:[trigger,extra,...jobs]}}
test('second unmentioned original',two,false)
test('explicit fanout',{...two,path:[{...pub,scope:{visibility:'public',mentions:['a','c']}}]})
test('wrong human root',{...wake,humanRootMessageId:'answer'},false)
test('private trigger to B for A',{...wake,path:[root]},false)
for(const delta of [{recipient:A},{recipient:{...C,bindingId:'c2'}},{source:{messageId:'other'}},
  {source:{batchId:'plan',taskId:'bogus'}},{chainId:'wrong'},{groupId:'wrong'}]){
  test('sibling '+JSON.stringify(delta),{...wake,before:{...wake.before,inbox:[trigger,jobs[0],{...jobs[1],...delta}]}},false)
}
test('dispatcher binding reused',{...batch,tasks:[tasks[0],{...tasks[1],recipient:{...C,bindingId:A.bindingId}}]},false,'TaskBatch')
test('self check caller injection',{groupId:'g',sessionId:'b'},false,'SelfCheckInput')
const unknown={role:'unknown',state:'unknown',evidence:'unknown',reason:'missing_key'}
test('unknown visible in self check',{ok:true,value:[{groupId:'g',identity:unknown}]},true,'SelfCheckOutput')
test('unknown has no pane',{sessionId:'b',visible:true,groups:[{groupId:'g',identity:unknown}]},false,'MemberPane')
test('wake body',{...wake.wake,body:'note'},false,'Wake')
console.log('R5 checks',checks,'mismatches',failures)
process.exitCode=Number(failures>0)
