import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {fixture} from './fixture.mjs'

test('switch rechecks the entire snapshot, expiry, ordering and channel disposal',async()=>{
  const stops=[], requests=[], opened=[]
  let plugin,port,clock=0,timer
  const ctx = {
    effect(start){stops.push(start())},
    inject(names,fn){if(names.includes('uiWorkspace'))fn(ctx)},
    provide(name,value){port=value},
    uiWorkspace:{openSession:id=>opened.push(id)}
  }
  runInNewContext(readFileSync('src/client/index.js','utf8'),{
    window:{__ModuleLoader__:{load:e=>{plugin=e.factory()}}},
    AbortController,AbortSignal,performance:{now:()=>clock},setTimeout:fn=>timer=fn,clearTimeout:()=>{timer=null},
    fetch(_,options){
      const pending=Promise.withResolvers()
      requests.push({signal:options.signal,send:view=>pending.resolve({ok:true,json:async()=>view})})
      return pending.promise
    }
  })
  plugin.apply(ctx)
  const fresh=()=>fixture({member:'m',nonmember:'n',unknown:'u'})
  requests.shift().send(fresh())
  await new Promise(resolve=>setImmediate(resolve))
  let changes=0
  port.subscribe(()=>changes++)
  const navigate=()=>port.navigate('m','Atlas')
  const first=navigate(),second=navigate()
  requests.pop().send(fresh())
  await second
  requests.shift().send(fresh())
  await first
  assert.deepEqual(opened,['m'])
  const expired=navigate()
  clock+=3100
  requests.shift().send(fresh())
  await expired
  const revoked=navigate()
  requests.shift().send({...fresh(),directory:[],panes:[]})
  await revoked
  const poll=timer()
  requests.shift().send(fresh())
  await poll
  const late=navigate()
  const request=requests.shift()
  stops.reverse().forEach(stop=>stop())
  assert.ok(request.signal.aborted)
  request.send(fresh())
  await late
  await assert.rejects(port.ownerCommand({type:'create'}))
  assert.equal(timer,null)
  assert.equal(changes,3)
  assert.deepEqual(opened,['m'])
  assert.equal(port.getSnapshot().status,'error')
})
