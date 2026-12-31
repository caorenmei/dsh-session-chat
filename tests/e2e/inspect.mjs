// Run only after both isolated Web processes have stopped.
import assert from 'node:assert/strict'
import {readFileSync,readdirSync,realpathSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {is} from '../../packages/contracts/index.js'
const root = resolve(import.meta.dirname,'../..')
const log = readFileSync(join(root,'evidence/v04/M6.1/restart.ndjson'),'utf8').trim().split('\n').map(x=>JSON.parse(x))
assert.equal(log.at(-1).failed,false)
const home = realpathSync.native(log[0].home)
assert.equal(dirname(home),resolve(root,'.tmp'))
assert.match(home,/v04-m61-[\w-]+$/)
const data = join(home,'profiles/web/groups-v04')
const database = join(data,'store/host.sqlite')
assert.equal(realpathSync.native(database),database)
const db = new DatabaseSync(database,{readOnly:true})
try {
  const read = name => db.prepare('SELECT id,value FROM records WHERE bucket=?').all(name)
    .map(({id,value})=>({id,value:JSON.parse(value)}))
  const [group] = read('lifecycle.groups')
  assert.equal(read('lifecycle.groups').length,1)
  assert.equal(group.value.record.state,'deleted')
  assert.equal(group.value.cleanup,'complete')
  assert.equal(read('integration.deleted').length,1)
  assert.equal(read('integration.keys')[0].value,group.value.record.keyId)
  const folder = join(home,'work/.dsh/groups/g-'+Buffer.from(group.id).toString('hex'))
  assert.equal(realpathSync.native(folder),folder)
  assert.deepEqual(readdirSync(folder),['tombstone.json'])
  const terminal = JSON.parse(readFileSync(join(folder,'tombstone.json')))
  assert.ok(is('SignatureEnvelope',terminal))
  assert.deepEqual(terminal,group.value.tombstone)
  const counts = {}
  for (const name of ['messages','outbox','inbox','claims','results','attempts']) {
    const items = read('messaging.'+name)
    counts[name] = items.length
    assert.equal(items.length,name==='attempts'?4:3)
    if (name==='outbox') for (const {value} of items) assert.ok(is('OutboxItem',value))
    if (name==='inbox') for (const {value} of items) assert.equal(value.status,'succeeded')
  }
  console.log(JSON.stringify({home,groupId:group.id,revision:group.value.revision,counts,
    state:group.value.record.state,cleanup:group.value.cleanup,remaining:readdirSync(folder)}))
} finally { db.close() }
