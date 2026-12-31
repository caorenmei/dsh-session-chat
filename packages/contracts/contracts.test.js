import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { is, tools, canonicalBytes, sameLocation } from '@dsh-groups/contracts'
import { declarations } from './generate.js'

const valid = (n,x) => assert.equal(is(n,x),true,n)
const invalid = (n,x) => assert.equal(is(n,x),false,n)
const groupId = 'g'
const sessionId = 's'
const location = { directoryId:'D', executionHostId:'host' }
const base = { groupId, version:'0.4', revision:3, canonical:location }
const admin = { role:'admin', sessionId:'a', bindingId:'ba', location }
const payload = { ...base, kind:'group', adminSessionId:'a' }
const input = { algorithm:'test', keyId:'k', payload }
const effective = { role:'member', state:'active', evidence:'file_and_host_verified' }
const unknown = { role:'unknown', state:'unverified', evidence:'file_only', reason:'missing_key' }
const none = { role:'none', state:'active', evidence:'file_only', reason:'no_binding' }
const caller = { kind:'session', sessionId, location }
const requestId = 'r'
const deliveryId = 'd'
const claimId = 'c'
const recipient = { sessionId, bindingId:'b' }
const sender = { kind:'owner' }
const messageId = 'm'
const chainId = 'h'

test('generated declarations match registry', () => {
  assert.equal(readFileSync(new URL('./index.d.ts',import.meta.url),'utf8').replaceAll('\r\n','\n'),declarations)
})
test('closed identity documents and exact Host locators', () => {
  for (const data of [payload,{ ...base, kind:'roster', entries:[admin] },
    { ...base, kind:'binding', binding:admin },{ ...base, kind:'discovery', location },
    { ...base, kind:'tombstone', state:'deleted' }])
    valid('SignatureEnvelope',{ input:{ ...input, payload:data }, signature:'fixture' })
  for (const delta of [{ version:'0.5' },{ revision:-1 },{ revision:2**53 },{ token:'x' },
    { groupId:' ' },{ groupId:'\ud800' },{ messages:[] }])
    invalid('IdentityPayload',{ ...payload,...delta })
  invalid('Roster',{ ...base, kind:'roster', entries:[admin,admin] })
  for (const delta of [{ executionHostId:'other' },{ directoryId:'d' },{ directoryId:'D/.' }]) {
    const other = { ...location,...delta }
    assert.equal(sameLocation(location,other),false)
    invalid('SessionBinding',{ ...base, kind:'binding', binding:{ ...admin, location:other } })
  }
})
test('canonical UTF-8 bytes cover protected header and payload independently of key order', () => {
  const golden = '{"algorithm":"test","keyId":"k","payload":{"adminSessionId":"a","canonical":{"directoryId":"D","executionHostId":"host"},"groupId":"g","kind":"group","revision":3,"version":"0.4"}}'
  assert.equal(new TextDecoder().decode(canonicalBytes(input)),golden)
  assert.deepEqual(canonicalBytes(JSON.parse(golden)),canonicalBytes(input))
  assert.notDeepEqual(canonicalBytes({ ...input,keyId:'k2' }),canonicalBytes(input))
  assert.throws(() => canonicalBytes({ ...input,signature:'x' }))
})
test('unknown is never none, verified or a pending admin', () => {
  for (const state of ['unknown','unverified','conflict']) {
    valid('Identity',{ ...unknown,state })
    invalid('Identity',{ ...unknown,state,role:'none' })
    invalid('Identity',{ ...effective,state })
  }
  invalid('Identity',{ ...effective,evidence:'file_only' })
  invalid('Identity',{ ...effective,state:'pending_rebind',role:'admin' })
  valid('Identity',{ ...effective,state:'pending_rebind' })
})
test('only verified permanent absence can enter pending, archive pauses', () => {
  const absent = { event:'admin_absent', from:'active', to:'pending_rebind',
    oldSessionId:'a', absence:'confirmed_permanent', canonicalFileValid:true }
  valid('Transition',absent)
  valid('Transition',{ ...absent,from:'paused' })
  for (const delta of [{ event:'admin_archived' },{ absence:'delete_failed' },{ absence:'handle_busy' },
    { canonicalFileValid:false },{ from:'deleted' },{ from:'unknown' }])
    invalid('Transition',{ ...absent,...delta })
  valid('Transition',{ event:'admin_archived',from:'active',to:'paused' })
  valid('LifecycleObservation',{ groupId,event:'admin_delete_failed' })
  invalid('LifecycleObservation',{ groupId,event:'member_removed',bindingId:'ba',role:'admin' })
})
test('owner group-mode creation and rebind require new admin and original directory', () => {
  const created = { event:'created', from:'new', to:'active', actor:'owner', mode:'group',
    canonical:location, location, newSessionId:'new', signedBindingCommitted:true }
  valid('Transition',created)
  const rebound = { ...created,event:'admin_rebound',from:'pending_rebind',
    oldSessionId:'a',originalCanonical:location }
  valid('Transition',rebound)
  for (const delta of [{ actor:'admin' },{ mode:'fork' },{ newSessionId:'a' },
    { originalCanonical:{ ...location,directoryId:'moved' } },{ signedBindingCommitted:false }])
    invalid('Transition',{ ...rebound,...delta })
})
test('terminal group deletion retains sessions and binds both tombstones', () => {
  const transition = { event:'group_deleted', from:'paused', to:'deleted', actor:'owner', explicit:true,
    signedTombstone:{ input:{ ...input,payload:{ ...base,kind:'tombstone',state:'deleted' } },signature:'s' },
    hostTombstoneCommitted:true,revokeAll:true,deleteSessions:false,deleteMemberMemory:false,cleanup:'pending' }
  valid('LifecycleEvent',{ groupId,revision:3,transition })
  invalid('LifecycleEvent',{ groupId,revision:4,transition })
  for (const delta of [{ explicit:false },{ deleteSessions:true },{ hostTombstoneCommitted:false },
    { signedTombstone:{ input,signature:'s' } }]) invalid('Transition',{ ...transition,...delta })
})
test('runtime caller stays outside every model argument', () => {
  const args = [{ groupId },{ groupId,requestId,parentMessageId:'m',body:'reply' },
    { deliveryId },{ claimId,status:'unknown' },{ groupId,requestId,instruction:'work' }]
  valid('SelfCheckInput',{})
  Object.entries(tools).forEach(([name,[schema,output]],i) => {
    valid('ToolInvocation',{ caller,name,args:args[i] })
    valid(output,{ ok:false,code:'FORBIDDEN' })
    for (const field of ['caller','sessionId','role','path','executionHostId','bindingId','chainId'])
      invalid(schema,{ ...args[i],[field]:'fake' })
    invalid('ToolInvocation',{ name,args:args[i] })
  })
  invalid('AuthorizationRequest',{ caller,operation:'claim',groupId })
  invalid('AuthorizationResult',{ allowed:true,token:'grant' })
  invalid('OwnerSend',{ caller,args:{ groupId,requestId,body:'hi',scope:{ visibility:'public',mentions:[] } } })
})
const receipt = { key:{ sender,requestId },contentDigest:'digest',committed:{ kind:'message',messageId } }
const row = { groupId,deliveryId,recipient,source:{ messageId },chainId,status:'queued',memory:{} }
const claim = { key:{ deliveryId,recipient },claimId }
const counter = { used:1,limit:2 }
const budget = { chainId,humanRootMessageId:messageId,hops:counter,deliveries:counter,rate:counter,
  quota:counter,windowStartMs:0,windowDurationMs:10 }
const outbox = [{ outboxId:'o',wake:{ deliveryId,hint:'claim' },attempts:0,status:'pending' }]
test('sender key, delivery authorization and first terminal result are unique', () => {
  const snapshot = { receipts:[receipt],inbox:[{ ...row,status:'unknown' }],claims:[claim],
    results:[{ claimId,status:'unknown' }] }
  valid('UniqueRows',snapshot)
  invalid('RequestKey',{ sender,requestId:'' })
  for (const delta of [{ receipts:[receipt,{ ...receipt,contentDigest:'other' }] },
    { claims:[claim,{ ...claim,claimId:'new' }] },
    { claims:[{ ...claim,key:{ deliveryId,recipient:{ ...recipient,bindingId:'revoked' } } }] },
    { results:[...snapshot.results,{ claimId,status:'failed' }] },
    { inbox:[...snapshot.inbox,{ ...row,deliveryId:'duplicate' }] }])
    invalid('UniqueRows',{ ...snapshot,...delta })
})
test('message recipients, wake privacy and budget limits', () => {
  const message = { groupId,messageId,requestId,sender,chainId,body:'hi',
    scope:{ visibility:'public',mentions:[sessionId] } }
  const commit = { receipt,budget,message,inbox:[row],outbox }
  valid('Commit',commit)
  invalid('Commit',{ ...commit,message:{ ...message,scope:{ visibility:'public',mentions:['other'] } } })
  invalid('MessageScope',{ visibility:'private',recipient:[sender,sender] })
  invalid('Wake',{ ...outbox[0].wake,body:'secret' })
  invalid('AutomationBudget',{ ...budget,hops:{ used:3,limit:2 } })
})
test('batch commits require all task, delivery and notification links', () => {
  const batchId = 'b1', taskId = 't'
  const batch = { groupId,batchId,requestId,chainId,admin:{ sessionId:'a',bindingId:'ba' },
    instruction:'work',tasks:[{ taskId,recipient,instruction:'one',deliveryId }] }
  const commit = { batch,budget,outbox,inbox:[{ ...row,source:{ taskId,batchId } }],
    receipt:{ ...receipt,key:{ sender:{ kind:'session',sessionId:'a' },requestId },
      committed:{ kind:'dispatch',batchId } } }
  valid('Commit',commit)
  for (const delta of [{ inbox:[] },{ outbox:[] },{ inbox:[row] },{ receipt }])
    invalid('Commit',{ ...commit,...delta })
})
test('self-check, icon, pane and switch disclose only closed fields', () => {
  const groups = [{ groupId,identity:unknown }]
  const target = { sessionId,groups,icon:'unknown' }
  valid('DirectoryIcon',target)
  invalid('DirectoryIcon',{ ...target,icon:'unlit' })
  valid('DirectoryIcon',{ ...target,icon:'unlit',groups:[{ groupId,identity:none }] })
  valid('DirectoryIcon',{ ...target,icon:'lit',groups:[...groups,{ groupId:'g2',identity:effective }] })
  const confirmation = { target,targetName:'Session',selectedGroupId:groupId,
    viewOnly:true,grantsMembership:false,requiresConfirmation:true }
  valid('SwitchConfirmation',confirmation)
  invalid('SwitchConfirmation',{ ...confirmation,requiresConfirmation:false })
  invalid('MemberPane',{ sessionId,visible:true,groups })
  valid('MemberPane',{ sessionId,visible:false,closePage:true,reason:'unverified' })
  for (const field of ['roster','messages','private','memory','path','token','toolCalls']) {
    const leak = [{ groupId,identity:{ ...none,[field]:'secret' } }]
    invalid('SelfCheckOutput',{ ok:true,value:leak })
    invalid('DirectoryIcon',{ ...target,icon:'unlit',groups:leak })
    invalid('GroupPanel',{ empty:'no_groups',[field]:[] })
    invalid('MemberPane',{ sessionId,visible:true,groups:[{ groupId,identity:effective }],[field]:[] })
  }
})
test('default is newest verified ordinary member in canonical directory or room empty state', () => {
  const c = { sessionId,location,createdAtMs:2,identity:effective }
  const candidates = [c,{ ...c,sessionId:'old',createdAtMs:1 },
    { ...c,sessionId:'admin',identity:{ ...effective,role:'admin' },createdAtMs:4 },
    { ...c,sessionId:'other',location:{ ...location,directoryId:'other' },createdAtMs:5 },
    { ...c,sessionId:'unknown',identity:unknown,createdAtMs:6 }]
  const context = { groupId,canonical:location,candidates,selection:{ view:'ordinary_member',sessionId } }
  valid('DefaultSelection',context)
  for (const other of candidates.slice(1))
    invalid('DefaultSelection',{ ...context,selection:{ ...context.selection,sessionId:other.sessionId } })
  valid('DefaultSelection',{ ...context,candidates:candidates.slice(2),
    selection:{ view:'room',empty:'no_eligible_member' } })
})

test('same key reuses only matching content, including dispatch replay', () => {
  const stored = { operation:'send',args:{ groupId,requestId,scope:{ visibility:'public',mentions:[] },body:'hi' } }
  const replay = { stored,incoming:stored,existing:receipt,key:receipt.key,contentDigest:'digest',outcome:'reuse' }
  valid('RequestReplay',replay)
  invalid('RequestReplay',{ ...replay,contentDigest:'other' })
  valid('RequestReplay',{ ...replay,contentDigest:'other',outcome:'IDEMPOTENCY_CONFLICT' })
  invalid('RequestReplay',{ ...replay,key:{ sender,requestId:'other' } })
  const dispatch = { operation:'dispatch',args:{ groupId,requestId,instruction:'work' } }
  const key = { requestId,sender:{ kind:'session',sessionId } }
  valid('RequestReplay',{ ...replay,key,stored:dispatch,incoming:dispatch,
    existing:{ ...receipt,key,committed:{ kind:'dispatch',batchId:'b' } } })
  for (const incoming of [{ ...stored,args:{ ...stored.args,body:'other' } },
    { operation:'retry',args:{ groupId,requestId,deliveryId,sideEffectsAcknowledged:true } }]) {
    invalid('RequestReplay',{ ...replay,incoming })
    valid('RequestReplay',{ ...replay,incoming,outcome:'IDEMPOTENCY_CONFLICT' })
  }
  const { stored:_,...missing } = replay
  invalid('RequestReplay',missing)
})
test('charges cannot replace human root, reset counters or raise ceilings', () => {
  const charge = { before:budget,after:{ ...budget,deliveries:{ used:2,limit:2 } } }
  valid('BudgetCharge',charge)
  for (const delta of [{ humanRootMessageId:'other' },{ rate:{ used:0,limit:2 } },
    { quota:{ used:1,limit:3 } },{ chainId:'new' }])
    invalid('BudgetCharge',{ ...charge,after:{ ...budget,...delta } })
})
test('room entries exclude private data and internal calls', () => {
  const entry = { groupId,messageId,sender,mentions:[],body:'hi',visibility:'public' }
  valid('PublicRoomEntry',entry)
  invalid('PublicRoomEntry',{ ...entry,visibility:'private' })
  invalid('PublicRoomEntry',{ ...entry,toolCalls:[] })
})

test('paused and pending retain existing results without admitting new work', () => {
  for (const state of ['paused','pending_rebind']) {
    valid('WorkPrecondition',{ groupId,state,operation:'submit_result',existingClaimId:claimId })
    invalid('WorkPrecondition',{ groupId,state,operation:'submit_result' })
    for (const operation of ['send_public','send_private','reply','dispatch','wake','claim','retry'])
      invalid('WorkPrecondition',{ groupId,state,operation })
  }
})
const retryReceipt = { ...receipt,key:{ sender,requestId:'retry' },committed:{ kind:'retry',deliveryId:'new' } }
test('manual retries need a linked earlier attempt and separate delivery', () => {
  const prior = { ...row,status:'failed' }
  const retry = { ...row,deliveryId:'new',retryOf:deliveryId }
  const rows = { receipts:[receipt,retryReceipt],inbox:[prior,retry],claims:[claim],results:[{ claimId,status:'failed' }] }
  valid('UniqueRows',rows)
  invalid('UniqueRows',{ ...rows,inbox:[prior,{ ...retry,retryOf:'missing' }] })
  invalid('RetryInput',{ groupId,requestId,deliveryId,sideEffectsAcknowledged:false })
})

const agent = { kind:'session',sessionId }
const current = { admin:{ sessionId:'a',bindingId:'ba' },members:[recipient] }
const scope = { visibility:'private',recipient:agent }
const root = { groupId,messageId,requestId,sender,chainId,scope,body:'secret' }
const human = { state:'active',current,commit:{ message:root,budget,receipt,inbox:[row],outbox },
  request:{ caller:sender,args:{ groupId,requestId,scope,body:root.body } } }
const policy = { hops:2,rate:2,quota:2,deliveries:2,windowDurationMs:10,quotaUnit:'credit',
  costs:{ reply:1,dispatch:1,wake:1,claim:1,retry:1 } }
function automation(operation,deliveryCount=0) {
  const after = { ...budget,rate:{ used:2,limit:2 },quota:{ used:2,limit:2 },
    deliveries:{ used:1+deliveryCount,limit:2 } }
  if (['reply','dispatch'].includes(operation)) after.hops = { used:2,limit:2 }
  return { operation,deliveryCount,policy,nowMs:5,charge:{ before:budget,after } }
}
const answer = { ...root,messageId:'answer',parentMessageId:messageId,sender:agent,
  scope:{ visibility:'private',recipient:sender },body:'reply' }
const response = { state:'active',caller:recipient,current,automation:automation('reply'),
  reply:{ parent:root,original:row,args:{ groupId,requestId,parentMessageId:messageId,body:'reply' } },
  commit:{ message:answer,budget:automation('reply').charge.after,inbox:[],outbox:[],
    receipt:{ ...receipt,key:{ sender:agent,requestId },committed:{ kind:'message',messageId:'answer' } } } }
test('P1/P2 private replies return only to owner and cannot create a delivery', () => {
  const { commit,reply } = response
  valid('Commit',commit)
  valid('AutomaticCommit',response)
  const routed = { ...commit,inbox:[{ ...row,recipient:current.admin,source:{ messageId:'answer' } }],outbox }
  invalid('Commit',routed)
  invalid('Commit',{ ...routed,message:{ ...answer,scope:{ visibility:'private',
    recipient:{ kind:'session',sessionId:'a' } } } })
  for (const delta of [{ args:{ ...reply.args,mentions:[] } },{ args:{ ...reply.args,recipient:agent } },
    { original:{ ...row,recipient:{ ...recipient,bindingId:'old' } } },
    { parent:{ ...root,scope:{ visibility:'public',mentions:[] } } },
    { parent:{ ...root,scope:{ ...scope,recipient:{ ...agent,sessionId:'other' } } } },
    { parent:{ ...root,chainId:'other' } },{ parent:{ ...root,messageId:'other' } },
    { parent:{ ...root,parentMessageId:'earlier' } }])
    invalid('AutomaticCommit',{ ...response,reply:{ ...reply,...delta } })
  invalid('AutomaticCommit',{ ...response,reply:{ args:reply.args,parent:root } })
  const publicReply = { ...response,automation:automation('reply',1),
    reply:{ args:reply.args,parent:{ ...root,scope:{ visibility:'public',mentions:[] } } },
    commit:{ ...routed,budget:automation('reply',1).charge.after,
      message:{ ...answer,scope:{ visibility:'public',mentions:[] } } } }
  valid('AutomaticCommit',publicReply)
  invalid('AutomaticCommit',{ ...publicReply,reply:{ args:reply.args,parent:root } })
})
test('OwnerSend private target is one exact session, never the owner or a second destination', () => {
  valid('OwnerCommit',human)
  for (const recipient of [sender,[agent,agent]])
    invalid('OwnerSend',{ caller:sender,args:{ ...human.request.args,scope:{ ...scope,recipient } } })
  invalid('Message',{ ...root,scope:{ ...scope,mentions:[] } })
  const wrong = { ...row,recipient:current.admin }
  invalid('Commit',{ ...human.commit,inbox:[wrong] })
  invalid('Commit',{ ...human.commit,inbox:[row,{ ...wrong,deliveryId:'d2' }],
    outbox:[...outbox,{ ...outbox[0],outboxId:'o2',wake:{ deliveryId:'d2',hint:'claim' } }] })
  invalid('OwnerCommit',{ ...human,current:{ ...current,members:[] } })
})
test('public routing validates every live target and reserves empty mentions for admin', () => {
  const scope = { visibility:'public',mentions:[] }
  const route = { ...human,request:{ ...human.request,args:{ ...human.request.args,scope } },
    commit:{ ...human.commit,message:{ ...root,scope } } }
  invalid('OwnerCommit',route)
  scope.mentions.push(sessionId,'a')
  route.commit.inbox = [row,{ ...row,recipient:current.admin,deliveryId:'d2' }]
  route.commit.outbox = [...outbox,{ ...outbox[0],outboxId:'o2',wake:{ deliveryId:'d2',hint:'claim' } }]
  valid('OwnerCommit',route)
  invalid('OwnerCommit',{ ...route,current:{ ...current,members:[] } })
})
const attempt = { ...row,deliveryId:'new',retryOf:deliveryId }
const before = { receipts:[receipt],inbox:[{ ...row,status:'failed' }],claims:[claim],results:[{ claimId,status:'failed' }] }
const retryCommit = { state:'active',actor:'owner',warningShown:true,before,current:recipient,attempt,
  args:{ groupId,requestId:'retry',deliveryId,sideEffectsAcknowledged:true },receipt:retryReceipt,
  notification:{ ...outbox[0],outboxId:'new',wake:{ deliveryId:'new',hint:'claim' } },automation:automation('retry',1) }
test('R0-R4 retry snapshot preserves exact binding, chain, session and new receipt ownership', () => {
  const rows = { ...before,receipts:[receipt,retryReceipt],inbox:[...before.inbox,attempt] }
  valid('UniqueRows',rows)
  for (const delta of [{ recipient:{ ...recipient,bindingId:'rejoined' } },{ chainId:'other' },
    { recipient:current.admin },{ groupId:'other' },{ source:{ messageId:'other' } }])
    invalid('UniqueRows',{ ...rows,inbox:[...before.inbox,{ ...attempt,...delta }] })
  for (const receipts of [[receipt],[receipt,retryReceipt,{ ...retryReceipt,key:{ sender,requestId:'more' } }],
    [receipt,{ ...retryReceipt,key:receipt.key }],[receipt,{ ...retryReceipt,key:{ sender:agent,requestId } }],
    ...[deliveryId,'missing'].map(deliveryId => [receipt,{ ...retryReceipt,committed:{ kind:'retry',deliveryId } }])])
    invalid('UniqueRows',{ ...rows,receipts })
})
test('retry is owner-confirmed, charged and atomic, never a revoked grant, success or cycle', () => {
  valid('RetryCommit',retryCommit)
  for (const status of ['unknown','succeeded']) {
    const prior = { ...before,inbox:[{ ...row,status }],results:[{ claimId,status }] }
    assert.equal(is('RetryCommit',{ ...retryCommit,before:prior }),status === 'unknown')
  }
  for (const delta of [{ actor:'member' },{ warningShown:false },{ state:'paused' },
    { args:{ ...retryCommit.args,sideEffectsAcknowledged:false } },{ current:{ ...recipient,bindingId:'rejoin' } },
    { notification:outbox[0] },{ args:{ ...retryCommit.args,requestId } },{ automation:automation('claim') }])
    invalid('RetryCommit',{ ...retryCommit,...delta })
  const recent = { receipts:[receipt,retryReceipt],inbox:[...before.inbox,{ ...attempt,status:'unknown' }],
    claims:[claim,{ claimId:'c2',key:{ recipient,deliveryId:'new' } }],
    results:[...before.results,{ claimId:'c2',status:'unknown' }] }
  valid('UniqueRows',recent)
  invalid('RetryCommit',{ ...retryCommit,before:recent })
  const next = { ...retryCommit,before:recent,attempt:{ ...attempt,deliveryId:'next',retryOf:'new' },
    args:{ ...retryCommit.args,requestId:'again',deliveryId:'new' },
    receipt:{ ...retryReceipt,key:{ sender,requestId:'again' },committed:{ kind:'retry',deliveryId:'next' } },
    notification:{ ...outbox[0],outboxId:'next',wake:{ deliveryId:'next',hint:'claim' } } }
  valid('RetryCommit',next)
  invalid('RetryCommit',{ ...next,args:{ ...next.args,deliveryId },
    attempt:{ ...next.attempt,retryOf:deliveryId } })
  invalid('RetryCommit',{ ...retryCommit,before:{ ...before,receipts:[] } })
  const back = { ...retryReceipt,key:{ sender,requestId:'back' },committed:{ kind:'retry',deliveryId } }
  invalid('UniqueRows',{ ...recent,receipts:[...recent.receipts,back],
    inbox:[{ ...recent.inbox[0],retryOf:'new' },recent.inbox[1]] })
})


test('U1 same-group lifecycle must agree, paused and pending retain verified ordinary members', () => {
  const c = { sessionId,location,identity:effective,createdAtMs:1 }
  const view = { groupId,canonical:location,selection:{ view:'ordinary_member',sessionId } }
  const room = { view:'room',empty:'no_eligible_member' }
  for (const state of ['paused','pending_rebind']) {
    const retained = { ...c,identity:{ ...effective,state } }
    valid('DefaultSelection',{ ...view,candidates:[retained] })
    invalid('DefaultSelection',{ ...view,candidates:[retained,{ ...c,sessionId:'other',createdAtMs:0 }] })
  }
  for (const other of [{ ...c,location:{ ...location,executionHostId:'elsewhere' } },
    { ...c,identity:unknown },...['removed','archived'].map(reason => ({ ...c,identity:{ ...none,reason } }))]) {
    invalid('DefaultSelection',{ ...view,candidates:[other] })
    valid('DefaultSelection',{ ...view,candidates:[other],selection:room })
  }
})
test('P3/P4 message and room attribution require a distinct parent for sessions', () => {
  for (const [name,value] of [['Message',{ ...root,scope:{ visibility:'public',mentions:[] } }],
    ['PublicRoomEntry',{ groupId,messageId,sender,mentions:[],body:'hi',visibility:'public' }]]) {
    valid(name,value)
    valid(name,{ ...value,sender:agent,parentMessageId:'parent' })
    invalid(name,{ ...value,sender:agent })
    for (const author of [sender,agent]) invalid(name,{ ...value,sender:author,parentMessageId:messageId })
  }
})
test('I1 all C0, DEL and C1 controls are invalid inside identifiers', () => {
  for (let n=0;n<=159;n++) if (n<32 || n>=127) invalid('Identifier','a'+String.fromCharCode(n)+'b')
  valid('Identifier','a~b')
  valid('Identifier','a\u00a1b')
})
test('automatic work requires explicit matching Host policy, time and exact costs', () => {
  for (const operation of Object.keys(policy.costs)) {
    const check = automation(operation,['retry','dispatch'].includes(operation) ? 1 : 0)
    const work = { groupId,state:'active',operation,automation:check }
    valid('WorkPrecondition',work)
    const { policy:_,...missing } = check
    invalid('WorkPrecondition',{ groupId,state:'active',operation })
    for (const delta of [{ nowMs:10 },{ policy:{ ...policy,quota:3 } },{ policy:{ ...policy,costs:{} } },
      { charge:{ before:budget,after:budget } }])
      invalid('AutomationCheck',{ ...check,...delta })
    invalid('WorkPrecondition',{ ...work,automation:missing })
    for (const state of ['paused','pending_rebind','deleted','unknown'])
      invalid('WorkPrecondition',{ ...work,state })
  }
  const { policy:_,...missing } = response.automation
  invalid('AutomaticCommit',{ ...response,automation:missing })
})
test('claim wins only while active and bound, recovery reuses original grant without new work', () => {
  const first = { state:'active',operation:'claim',current:recipient,caller:recipient,item:row,grant:claim,
    automation:automation('claim') }
  valid('ClaimAccess',first)
  invalid('ClaimAccess',{ ...first,item:{ ...row,status:'claimed' } })
  for (const state of ['paused','pending_rebind']) {
    invalid('ClaimAccess',{ ...first,state })
    for (const operation of ['recover_claim','submit_result']) {
      const retained = { operation,state,current:recipient,caller:recipient,item:{ ...row,status:'claimed' },
        grant:claim,existingClaimId:claimId,followOn:false }
      valid('ClaimAccess',retained)
      for (const delta of [{ existingClaimId:'other' },{ caller:current.admin },{ followOn:true },
        { current:{ ...recipient,bindingId:'new' } },{ state:'deleted' },{ state:'unknown' }])
        invalid('ClaimAccess',{ ...retained,...delta })
    }
  }
  invalid('ClaimAccess',{ ...first,current:{ ...recipient,bindingId:'new' } })
})
test('memory distinguishes unused, checked absent and versioned empty files', () => {
  for (const memory of [{},{ groupRevision:null },{ groupRevision:'empty-file-rev',memberRevision:null }])
    valid('MemoryVersions',memory)
  invalid('MemoryVersions',{ memberRevision:'' })
})
test('pause causes, failed rebind and late cleanup cannot reactivate a group', () => {
  const resume = { event:'owner_resumed',from:'paused',to:'active',adminPresent:true,
    adminArchived:false,ownerPaused:false,bindingVerified:true }
  valid('Transition',resume)
  for (const delta of [{ adminArchived:true },{ event:'admin_unarchived',ownerPaused:true },
    { from:'deleted' },{ event:'rebind_failed',from:'pending_rebind' }])
    invalid('Transition',{ ...resume,...delta })
  valid('LifecycleObservation',{ groupId,event:'rebind_failed' })
  const update = { groupId,revision:4,state:'deleted',before:'pending',after:'pending' }
  valid('CleanupUpdate',update)
  valid('CleanupUpdate',{ ...update,after:'complete' })
  invalid('CleanupUpdate',{ ...update,before:'complete' })
  invalid('CleanupUpdate',{ ...update,state:'active' })
  valid('SwitchDecision',{ sessionId,groupId,decision:'cancel' })
  invalid('SwitchDecision',{ sessionId,groupId,decision:'cancel',send:true })
})


test('private claim recovery discloses only the addressed message to its exact endpoint', () => {
  const access = { operation:'recover_claim',state:'pending_rebind',current:recipient,caller:recipient,
    item:{ ...row,status:'claimed' },grant:claim,existingClaimId:claimId,followOn:false }
  const value = { claimId,access:'recovered',work:{ message:root } }
  valid('ClaimRead',{ access,output:{ ok:true,value } })
  for (const delta of [{ access:'first' },{ claimId:'other' },
    { work:{ message:{ ...root,scope:{ ...scope,recipient:{ ...agent,sessionId:'a' } } } } },
    { work:{ message:{ ...root,messageId:'other' } } }])
    invalid('ClaimRead',{ access,output:{ ok:true,value:{ ...value,...delta } } })
})
test('dispatch requires exact live admin, every bound target and matching policy charge', () => {
  const batchId = 'batch', taskId = 'task', admin = current.admin
  const batch = { groupId,batchId,requestId,chainId,admin,instruction:'work',
    tasks:[{ taskId,recipient,instruction:'one',deliveryId }] }
  const check = automation('dispatch',1)
  const commit = { batch,budget:check.charge.after,outbox,inbox:[{ ...row,source:{ taskId,batchId } }],
    receipt:{ ...receipt,key:{ sender:{ kind:'session',sessionId:admin.sessionId },requestId },
      committed:{ kind:'dispatch',batchId } } }
  const x = { state:'active',caller:admin,current,commit,automation:check }
  valid('AutomaticCommit',x)
  for (const delta of [{ caller:recipient },{ current:{ admin,members:[] } },
    { state:'pending_rebind' },{ automation:automation('retry',1) },{ commit:{ ...commit,budget } }])
    invalid('AutomaticCommit',{ ...x,...delta })
})


const publicScope = { visibility:'public',mentions:[sessionId] }
const publicRoot = { ...root,scope:publicScope }
const middle = { ...publicRoot,sender:agent,messageId:'mid',parentMessageId:messageId,requestId:'mid-key' }
const pinned = { humanRootMessageId:messageId,path:[publicRoot] }
function charged(operation,count,id) {
  const check = structuredClone(automation(operation,count))
  for (const b of Object.values(check.charge)) b.humanRootMessageId = id
  return check
}
function publicAnswer(parent,id) {
  const check = charged('reply',1,id)
  const args = { ...response.reply.args,parentMessageId:parent.messageId,mentions:[sessionId] }
  return { ...response,automation:check,reply:{ parent,args },
    commit:{ ...response.commit,budget:check.charge.after,outbox,
      inbox:[{ ...row,source:{ messageId:answer.messageId } }],
      message:{ ...answer,scope:publicScope,parentMessageId:parent.messageId } } }
}

test('RR-1 human messages have no parent and automatic answers never mint a root', () => {
  const wrong = { ...human.commit,budget:{ ...budget,humanRootMessageId:'other' } }
  invalid('Commit',wrong)
  invalid('OwnerCommit',{ ...human,commit:wrong })
  invalid('Message',{ ...publicRoot,parentMessageId:'earlier' })
  invalid('PublicRoomEntry',{ groupId,sender,messageId,...publicScope,body:'hi',parentMessageId:'earlier' })
  valid('HostChain',{ ...pinned,path:[root],automatic:response })
  valid('HostChain',{ ...pinned,automatic:publicAnswer(publicRoot,messageId) })
  for (const [parent,id] of [[publicRoot,'other'],[publicRoot,'answer'],[middle,'mid'],[middle,'answer'],
    [{ ...middle,parentMessageId:'answer' },messageId]])
    invalid('AutomaticCommit',publicAnswer(parent,id))
})

test('RR-1 HostChain joins every public hop to the stored root and exact parent', () => {
  const parent = { ...middle,messageId:'next',parentMessageId:'mid',requestId:'next-key' }
  const path = [publicRoot,middle,parent]
  const x = { ...pinned,path,automatic:publicAnswer(parent,messageId) }
  valid('HostChain',x)
  for (const delta of [{ path:[] },{ path:[middle,parent] },{ path:[publicRoot,parent] },
    { path:[root,middle,parent] },{ path:[publicRoot,{ ...middle,chainId:'else' },parent] },
    { path:[publicRoot,middle,{ ...parent,body:'changed' }] },{ humanRootMessageId:'other' },
    { automatic:publicAnswer(parent,'other') }]) invalid('HostChain',{ ...x,...delta })
})

function retrySource(source,record) {
  return { ...retryCommit,attempt:{ ...attempt,source },
    before:{ ...before,receipts:[record],inbox:[{ ...before.inbox[0],source }] } }
}
const midReceipt = { ...receipt,key:{ sender:agent,requestId:middle.requestId },
  committed:{ kind:'message',messageId:'mid' } }
test('RR-2 retries verify unique source author, chain, request and exact endpoint', () => {
  valid('HostChain',{ ...pinned,path:[root],retry:retryCommit })
  invalid('RetryCommit',{ ...retryCommit,automation:charged('retry',1,'other') })
  const retry = retrySource({ messageId:'mid' },midReceipt)
  const x = { ...pinned,path:[publicRoot,middle],retry }
  valid('HostChain',x)
  invalid('RetryCommit',{ ...retry,automation:charged('retry',1,'mid') })
  const changed = { ...midReceipt,key:{ ...midReceipt.key,sender:{ ...agent,sessionId:'another' } } }
  invalid('HostChain',{ ...x,retry:retrySource(retry.attempt.source,changed) })
  invalid('HostChain',{ ...x,retry:retrySource(retry.attempt.source,{ ...midReceipt,key:{ sender:agent,requestId } }) })
  for (const extra of [changed,{ ...receipt,key:{ sender:agent,requestId } }])
    invalid('RetryCommit',{ ...retry,before:{ ...retry.before,receipts:[midReceipt,extra] } })
  invalid('HostChain',{ ...x,path:[{ ...publicRoot,groupId:'else' },middle] })
  invalid('HostChain',{ ...x,path:[publicRoot,{ ...middle,scope:{ ...publicScope,mentions:['other'] } }] })
})

function claimResponse(work,item=row,recover=false,id=messageId) {
  const access = { caller:recipient,current:recipient,item,grant:claim,
    ...(recover ? { operation:'recover_claim',existingClaimId:claimId,state:'paused',followOn:false } :
      { operation:'claim',state:'active',automation:charged('claim',0,id) }) }
  return { access,output:{ ok:true,value:{ claimId,work,access:recover?'recovered':'first' } } }
}
test('RR-2 first reads bind author to budget, recovery binds stored path without policy', () => {
  invalid('ClaimRead',claimResponse({ message:root },row,false,'other'))
  const item = { ...row,source:{ messageId:'mid' } }
  invalid('ClaimRead',claimResponse({ message:middle },item,false,'mid'))
  for (const recover of [false,true]) {
    const original = { ...item,status:recover?'claimed':'queued' }
    const read = claimResponse({ message:middle },original,recover)
    const x = { ...pinned,path:[publicRoot,middle],original,read }
    valid('HostChain',x)
    invalid('HostChain',{ ...x,humanRootMessageId:'mid' })
    invalid('HostChain',{ ...x,path:[publicRoot,{ ...middle,body:'other' }] })
    invalid('HostChain',{ ...x,original:{ ...original,recipient:current.admin } })
    const privateItem = { ...row,status:original.status }
    const privateRead = claimResponse({ message:root },privateItem,recover)
    valid('HostChain',{ ...pinned,path:[root],read:privateRead,original:privateItem })
    invalid('HostChain',{ ...pinned,read:privateRead,original:privateItem })
  }
})

function batchOperations() {
  const source = { batchId:'batch',taskId:'task' }
  const batch = { groupId,chainId,batchId:source.batchId,requestId,admin:current.admin,instruction:'plan',
    tasks:[{ taskId:source.taskId,recipient,deliveryId,instruction:'part' }] }
  const record = { ...receipt,key:{ requestId,sender:{ kind:'session',sessionId:batch.admin.sessionId } },
    committed:{ kind:'dispatch',batchId:source.batchId } }
  const original = { ...row,source }
  const check = automation('dispatch',1)
  const automatic = { current,state:'active',caller:batch.admin,automation:check,
    commit:{ batch,receipt:record,budget:check.charge.after,inbox:[original],outbox } }
  const retry = retrySource(source,record)
  const work = { taskId:source.taskId,instruction:'part' }
  const read = claimResponse(work,original)
  const wake = { state:'active',wake:outbox[0].wake,original,item:original,batch,automation:automation('wake') }
  return { source,batch,record,original,automatic,retry,work,read,wake }
}

const adminScope = { visibility:'public',mentions:[current.admin.sessionId] }
test('RR-1/RR-2 dispatch, batch retries, task reads and wakes share the pinned chain', () => {
  const { source,batch,record,original,automatic,retry,work,read,wake } = batchOperations()
  const pinned = { humanRootMessageId:messageId,path:[{ ...publicRoot,scope:adminScope }] }
  for (const op of [{ automatic },{ batch,retry },{ batch,original,read },wake]) {
    valid('HostChain',{ ...pinned,...op })
    invalid('HostChain',{ ...pinned,...op,path:[{ ...pinned.path[0],messageId:'other' }],humanRootMessageId:'other' })
  }
  invalid('RetryCommit',retrySource(source,{ ...record,key:receipt.key }))
  invalid('HostChain',{ ...pinned,retry,batch:{ ...batch,admin:recipient } })
  invalid('HostChain',{ ...pinned,read,original })
  invalid('HostChain',{ ...pinned,batch,original,read:claimResponse({ ...work,instruction:'other' },original) })
  invalid('HostChain',{ ...pinned,...wake,batch:{ ...batch,chainId:'other' } })
})

const adminDM = { ...root,scope:{ ...scope,recipient:{ ...agent,sessionId:current.admin.sessionId } } }
const leaf = { ...middle,messageId:'leaf',requestId:'leaf-key',parentMessageId:'mid' }
const trigger = { ...leaf,scope:adminScope }
function taskBranches() {
  const { batch,original,automatic,retry,work,read,wake } = batchOperations()
  const claimed = { ...original,status:'claimed' }
  return [{ automatic },wake,{ batch,original,read },
    { batch,original:claimed,read:claimResponse(work,claimed,true) },{ batch,retry }]
}

test('R3-1 dispatch, wake, first claim, recovery and retry use the final trigger endpoint', () => {
  for (const op of taskBranches()) {
    const x = { ...pinned,...op }
    for (const path of [[adminDM],[{ ...publicRoot,scope:adminScope }],
      [{ ...publicRoot,scope:{ visibility:'public',mentions:[] } }],
      [{ ...publicRoot,scope:{ visibility:'public',mentions:[sessionId,current.admin.sessionId] } }],
      [publicRoot,middle,trigger]])
      valid('HostChain',{ ...x,path })
    for (const path of [[root],[{ ...root,scope:{ ...scope,recipient:{ ...agent,sessionId:'old-admin' } } }],
      [publicRoot],[{ ...publicRoot,scope:adminScope },middle,leaf]])
      invalid('HostChain',{ ...x,path })
  }
})

test('R3-1 retry matches the recorded trigger binding and permits other mentioned recipients', () => {
  const { batch,retry } = batchOperations()
  const history = retry.before
  const delivery = { ...row,deliveryId:'trigger',recipient:batch.admin }
  const check = (message,...rows) => ({ ...pinned,path:[message],batch,retry:{ ...retry,
    before:{ ...history,receipts:[receipt,...history.receipts],inbox:[...history.inbox,...rows] } } })
  valid('HostChain',check(adminDM,delivery))
  invalid('HostChain',check(adminDM,{ ...delivery,recipient:{ ...batch.admin,bindingId:'old' } }))
  const other = { ...row,deliveryId:'other' }
  invalid('HostChain',check({ ...publicRoot,scope:{ visibility:'public',mentions:[] } },other))
  valid('HostChain',check({ ...publicRoot,scope:{ visibility:'public',
    mentions:[sessionId,batch.admin.sessionId] } },delivery,other))
})

test('R3-2 message and batch retries join all root, middle and leaf deliveries by ID', () => {
  const { batch,retry } = batchOperations()
  const record = { ...midReceipt,key:{ sender:agent,requestId:leaf.requestId },
    committed:{ kind:'message',messageId:leaf.messageId } }
  for (const task of [false,true]) {
    const path = [publicRoot,middle,task ? trigger : leaf]
    const action = task ? retry : retrySource({ messageId:leaf.messageId },record)
    const history = structuredClone(action.before)
    history.receipts.push(receipt,midReceipt)
    if (task) history.receipts.push(record)
    for (const m of task ? path : path.slice(0,-1))
      history.inbox.push({ ...row,deliveryId:'d-'+m.messageId,source:{ messageId:m.messageId },
        recipient:m === trigger ? batch.admin : recipient })
    history.inbox.push({ ...row,deliveryId:'else',chainId:'other',source:{ messageId:'else' } })
    const x = { ...pinned,path,retry:{ ...action,before:history },...(task ? { batch } : {}) }
    valid('HostChain',x)
    for (const m of path) for (const field of ['groupId','chainId']) {
      const y = structuredClone(x)
      y.retry.before.inbox.find(i => i.source.messageId === m.messageId)[field] = 'other'
      valid('UniqueRows',y.retry.before)
      if (m === middle) valid('RetryCommit',y.retry)
      invalid('HostChain',y)
    }
  }
})

test('R3-2 dispatch, wake and both claim modes reject group or chain changes at every hop', () => {
  const path = [publicRoot,middle,trigger]
  for (const op of taskBranches()) {
    const x = { ...pinned,...op,path }
    valid('HostChain',x)
    for (const node of path) for (const field of ['groupId','chainId'])
      invalid('HostChain',{ ...x,path:path.map(m => m === node ? { ...m,[field]:'other' } : m) })
  }
})

const emptyRoot = { ...publicRoot,scope:{ visibility:'public',mentions:[] } }
const multiRoot = { ...publicRoot,scope:{ visibility:'public',mentions:[sessionId,current.admin.sessionId] } }
const extraRoute = { ...row,deliveryId:'second',recipient:current.admin }
test('R4-1 either failed endpoint requires explicit multi-mention', () => {
  const history = structuredClone(before)
  history.inbox.push({ ...extraRoute,status:'failed' })
  history.claims.push({ claimId:'other',key:{ deliveryId:'second',recipient:current.admin } })
  history.results.push({ claimId:'other',status:'failed' })
  for (const { recipient,deliveryId } of history.inbox) {
    const retry = { ...retryCommit,current:recipient,before:history,
      args:{ ...retryCommit.args,deliveryId },attempt:{ ...attempt,recipient,retryOf:deliveryId } }
    valid('RetryCommit',retry)
    valid('HostChain',{ ...pinned,path:[multiRoot],retry })
    invalid('HostChain',{ ...pinned,path:[emptyRoot],retry })
  }
  valid('HostChain',{ ...pinned,path:[emptyRoot],retry:retryCommit })
})

test('R4-1 supplied snapshots enforce one endpoint on wake, first read, recovery and earlier hops', () => {
  const wake = { item:row,state:'active',wake:outbox[0].wake,automation:automation('wake') }
  for (const recover of [false,true]) {
    const original = { ...row,status:recover?'claimed':'queued' }
    const history = { inbox:[original,extraRoute],receipts:[receipt],claims:recover?[claim]:[],results:[] }
    for (const m of [emptyRoot,multiRoot]) {
      const read = claimResponse({ message:m },original,recover)
      for (const op of recover?[{ read }]:[{ read },wake]) {
        const x = { ...pinned,path:[m],original,...op,before:history }
        valid('HostChain',{ ...x,before:{ ...history,inbox:[original] } })
        assert.equal(is('HostChain',x),m === multiRoot)
      }
    }
  }
  const { batch,retry } = batchOperations()
  retry.before.inbox.push({ ...row,deliveryId:'first' },extraRoute)
  const x = { ...pinned,batch,retry }
  valid('HostChain',{ ...x,path:[multiRoot,middle,trigger] })
  invalid('HostChain',{ ...x,path:[emptyRoot,middle,trigger] })
})

function withSibling(batch,target=recipient) {
  const sibling = { ...batch.tasks[0],taskId:'second',deliveryId:'second',recipient:target }
  return { ...batch,tasks:[...batch.tasks,sibling] }
}
const siblingRow = { ...row,deliveryId:'second',source:{ batchId:'batch',taskId:'second' } }
test('R4-2 one binding per session on both task choices across all reuse branches', () => {
  for (const original of [batchOperations().original,siblingRow]) {
    const { batch,record,wake } = batchOperations()
    const { deliveryId,source } = original
    const work = { taskId:source.taskId,instruction:'part' }
    const read = recover => {
      const item = { ...original,status:recover?'claimed':'queued' }
      const response = claimResponse(work,item,recover)
      response.access.grant = { ...claim,key:{ deliveryId,recipient } }
      return { original:item,read:response }
    }
    const retry = structuredClone(retrySource(source,record))
    retry.before.inbox = [batchOperations().original,siblingRow].map(i =>
      i.deliveryId === deliveryId ? { ...i,status:'failed' } : i)
    retry.before.claims[0].key.deliveryId = retry.args.deliveryId = retry.attempt.retryOf = deliveryId
    const notify = { ...wake,item:original,original,wake:{ ...wake.wake,deliveryId } }
    for (const op of [notify,read(false),read(true),{ retry }]) {
      const plan = structuredClone(withSibling(batch))
      const x = { ...pinned,path:[adminDM],...op,batch:plan }
      valid('HostChain',x)
      plan.tasks.find(t => t.deliveryId !== deliveryId).recipient = { ...recipient,bindingId:'other' }
      invalid('TaskBatch',plan)
      invalid('HostChain',x)
    }
  }
})

test('R4-1 dispatch checks every supplied ancestor before inserting the batch', () => {
  const { automatic } = batchOperations()
  const history = { inbox:[{ ...row,deliveryId:'first' },extraRoute],receipts:[receipt],claims:[],results:[] }
  const x = { ...pinned,automatic,before:history }
  valid('HostChain',{ ...x,path:[multiRoot,middle,trigger] })
  invalid('HostChain',{ ...x,path:[emptyRoot,middle,trigger] })
})

test('R4-2 partial progress, independent batches, reserved IDs and sibling source integrity', () => {
  const op = batchOperations()
  const batch = withSibling(op.batch)
  const x = { ...pinned,path:[publicRoot,middle,trigger],batch,retry:op.retry }
  valid('HostChain',x)
  const history = x.retry.before
  history.inbox.push({ ...siblingRow,deliveryId:'old',chainId:'different',
    source:{ ...siblingRow.source,batchId:'old' },recipient:{ ...recipient,bindingId:'old' } })
  const check = i => ({ ...x,retry:{ ...x.retry,before:{ ...history,inbox:[...history.inbox,i] } } })
  valid('HostChain',check(siblingRow))
  valid('HostChain',check({ ...siblingRow,status:'cancelled' }))
  for (const delta of [{ recipient:current.admin },{ recipient:{ ...recipient,bindingId:'new' } },
    { groupId:'else' },{ chainId:'else' },{ source:{ ...siblingRow.source,taskId:'ghost' } },
    { deliveryId:'wrong' },{ source:{ messageId:'other' } },{ source:{ batchId:'other',taskId:'second' } }])
    invalid('HostChain',check({ ...siblingRow,...delta }))
  invalid('HostChain',check({ ...op.original,recipient:current.admin,deliveryId:'extra' }))
})

test('R4-1/R4-2 successor attempts keep the original route for messages and batches', () => {
  const { batch,retry } = batchOperations()
  for (const x of [{ ...pinned,path:[emptyRoot],retry:retryCommit },{ ...pinned,path:[adminDM],batch,retry }]) {
    const r = structuredClone(x.retry)
    const prior = { ...r.attempt,deliveryId:'prior',status:'failed' }
    r.before.inbox.push(prior)
    r.before.claims.push({ claimId:'previous',key:{ deliveryId:'prior',recipient } })
    r.before.results.push({ claimId:'previous',status:'failed' })
    r.before.receipts.push({ key:{ sender,requestId:'earlier' },committed:{ kind:'retry',deliveryId:'prior' },
      contentDigest:'earlier' })
    r.args.deliveryId = r.attempt.retryOf = 'prior'
    valid('HostChain',{ ...x,retry:r })
  }
})

test('R4-2 wake, reads and result submission join supplied siblings and outstanding grant', () => {
  const { batch,original,work,wake,read } = batchOperations()
  const claimed = { ...original,status:'claimed' }
  const recovery = claimResponse(work,claimed,true)
  const result = { ...recovery.access,operation:'submit_result' }
  for (const op of [wake,{ original,read },{ original:claimed,read:recovery },{ original:claimed,result }]) {
    const history = { receipts:[],inbox:[op.original,siblingRow],claims:op.original === claimed?[claim]:[],results:[] }
    const x = { ...pinned,path:[adminDM],...op,batch:withSibling(batch),before:history }
    valid('HostChain',x)
    if (op.result) invalid('HostChain',{ ...x,result:recovery.access })
    history.inbox[1] = { ...siblingRow,recipient:current.admin }
    invalid('HostChain',x)
  }
})

test('R5-1 private owner reply uses the stored original delivery and grant binding', () => {
  const original = { ...row,status:'claimed' }
  const before = { receipts:[receipt],inbox:[original],claims:[claim],results:[] }
  const automatic = { ...response,reply:{ ...response.reply,original } }
  const x = { ...pinned,path:[root],before,automatic }
  valid('HostChain',x)
  const caller = { ...recipient,bindingId:'rejoined' }
  const changed = { ...automatic,caller,current:{ ...current,members:[caller] },
    reply:{ ...automatic.reply,original:{ ...original,recipient:caller } } }
  valid('AutomaticCommit',changed)
  invalid('HostChain',{ ...x,automatic:changed })
  for (const delta of [{ deliveryId:'other' },{ status:'queued' }])
    invalid('HostChain',{ ...x,automatic:{ ...automatic,
      reply:{ ...automatic.reply,original:{ ...original,...delta } } } })
  const cancelled = { ...before,inbox:[{ ...row,status:'cancelled' }],claims:[] }
  valid('UniqueRows',cancelled)
  invalid('HostChain',{ ...x,before:cancelled })
  invalid('HostChain',{ ...x,before:{ ...before,claims:[{ ...claim,key:{ deliveryId,recipient:caller } }] } })
})

test('R5-2 recovery and result reuse the stored message or task grant', () => {
  const task = batchOperations()
  for (const [context,item,work] of [[{ path:[root] },row,{ message:root }],
    [{ path:[adminDM],batch:task.batch },task.original,task.work]]) {
    const original = { ...item,status:'claimed' }
    const before = { receipts:[],inbox:[original],claims:[claim],results:[] }
    const x = { ...pinned,...context,original,before }
    for (const state of ['active','paused','pending_rebind']) {
      const read = claimResponse(work,original,true)
      read.access.state = state
      const result = () => ({ ...read.access,operation:'submit_result' })
      valid('HostChain',{ ...x,read })
      valid('HostChain',{ ...x,result:result() })
      read.access.grant = { ...claim,claimId:'replacement' }
      read.access.existingClaimId = read.output.value.claimId = 'replacement'
      valid('ClaimRead',read)
      invalid('HostChain',{ ...x,read })
      invalid('HostChain',{ ...x,result:result() })
    }
  }
})

test('R5-2 first claim requires a fresh ID even when another delivery holds the grant', () => {
  const other = { ...row,source:{ messageId:'older' },deliveryId:'older',status:'claimed' }
  const stored = { ...claim,key:{ ...claim.key,deliveryId:other.deliveryId } }
  const before = { receipts:[],inbox:[row,other],claims:[stored],results:[] }
  const read = claimResponse({ message:root })
  const x = { ...pinned,path:[root],original:row,before,read }
  valid('UniqueRows',before)
  invalid('HostChain',x)
  read.access.grant = { ...claim,claimId:'fresh' }
  read.output.value.claimId = 'fresh'
  valid('HostChain',x)
})
