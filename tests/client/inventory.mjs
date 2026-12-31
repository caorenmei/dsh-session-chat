import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname,'../..')
const revision = 'ed0ad150c034725740c6d456abf5d32bb43d5b42'
const git = (...args) => execFileSync('git',args,{cwd:root})
const historical = git('ls-tree','-r','--name-only',revision,'src/client','tests/client')
  .toString().trim().split('\n')
console.log('Historical M5 source and tests at',revision)
const read = path => readFileSync(resolve(root,path))
for (const n of [1,2,3,4]) {
  const base = 'evidence/v04/M5.'+n
  const paths = historical.concat(readdirSync(resolve(root,base))
    .filter(name => name !== 'SHA256SUMS').map(name => base+'/'+name))
  const manifest = paths.sort().map(path => {
    const raw = historical.includes(path) ? git('show',revision+':'+path) : read(path)
    const bytes = path.endsWith('.png') ? raw : Buffer.from(raw.toString().replaceAll('\r\n','\n'))
    const digest = createHash('sha256').update(bytes).digest('hex')
    return digest+'  '+path+'\n'
  }).join('')
  const file = base+'/SHA256SUMS'
  assert.equal(read(file).toString().replaceAll('\r\n','\n'),manifest)
  console.log(base,paths.length,'files verified')
}

const rows = read('evidence/v04/M5.4/seed.ndjson').toString().trim().split('\n').map(s => JSON.parse(s))
const {ids} = JSON.parse(rows.find(row => row.line?.startsWith('M13 {"step":"host"')).line.slice(4))
assert.ok(rows.at(-1).failed === false && rows.some(r => r.chromeClosed && r.result[0] === 0))
assert.ok(!rows.some(r => r.failure || r.exception || r.ok === false || r.hit === false))
assert.deepEqual(rows.filter(r => r.console?.startsWith('M13 navigate')).map(r => r.console),
  ['M13 navigate '+ids.nonmember+' Harbor','M13 navigate '+ids.unknown+' Atlas','M13 navigate '+ids.member+' Atlas'])
for (const [label,match] of Object.entries({
  panel:/Please review/, empty:/没有合格/, narrow:/添加成员/, rebind:/原规范目录/,
  confirm:/未点亮会话不会获得群权限/, nonmember:/m13-next/, unknown:/m13-unknown/,
  member:/m13-first/, leading:/M13 nonmember/, pane:/Atlas · 成员 · 运行中/, loss:/已关闭群组页/,
})) {
  assert.match(rows.find(r => r.label === label).dom.text,match,label)
  assert.ok(read('evidence/v04/M5.4/'+label+'.png').length > 1000)
}
console.log('Browser sequence verified')
