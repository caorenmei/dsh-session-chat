import test from 'node:test'
import {fixture,owner,priv,ok,policy} from '../host/dispatch/fixture.js'
import {drain} from '../../src/host/integration/work.js'
for (const mode of ['quota','rejoin','claimed-rejoin','reprice']) test(mode,async t=>{
 const f=await fixture(t,{...policy,quota:mode==='quota'?2:mode==='reprice'?3:40})
 const pump=(recover=false)=>drain({...f,owner},recover)
 const send=async key=>f.delivery(ok(await f.send(priv('a'),key)).messageId)
 const id=await send('one')
 await pump()
 if(mode==='reprice') console.log('recovery',await pump(true))
 if(mode==='claimed-rejoin') ok(await f.claim('a',id))
 if(mode.includes('rejoin')){
   await f.command('remove_member','a')
   await f.command('add_member','a')
 }
 console.log(mode,'old claim', (await f.claim('a',id)).code)
 const next=await send('two')
 console.log(mode,'send drain',await pump(),'explicit drain',await pump(true),'transport calls',f.wakes.length,'inbox',(await f.rows('inbox')).map(i=>[i.deliveryId,i.status]))
 console.log(mode,'direct guarded wake of successor',await f.wake(next))
})
