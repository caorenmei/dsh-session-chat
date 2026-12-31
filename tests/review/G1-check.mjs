import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

// When preloaded by node --test, redirect only disposable fixture paths.
if (process.argv[1]?.endsWith('G1-check.mjs')) audit()
else registerHooks({
  load(url, context, next) {
    const result = next(url, context)
    if (!url.endsWith('/spikes/v04/identity/identity.test.mjs')) return result
    const source = result.source.toString()
    assert(source.includes("../../../.tmp/") && source.includes("'v04-m11-'"))
    console.log('Redirecting scratch to tests/review/G1-m11-*')
    return { ...result, source: source.replace('../../../.tmp/', '../../../tests/review/')
      .replace("'v04-m11-'", "'G1-m11-'") }
  }
})

function audit() {
  const rev = '3a784f9'
  const git = (...args) => execFileSync('git', args)
  const sha = bytes => createHash('sha256').update(bytes).digest('hex')
  const changed = git('diff', '--name-only', rev + '^', rev).toString().trim().split('\n')
  const scope = new Set()
  let mismatches = 0
  for (const [i, dir] of ['identity','lifecycle','integration'].entries()) {
    const base = 'evidence/v04/M1.' + (i+1)
    const manifest = base + (i ? '/SHA256SUMS' : '/files.txt')
    const files = git('ls-tree','-r','--name-only',rev,base,'spikes/v04/'+dir).toString().trim().split('\n')
    files.forEach(f => scope.add(f))
    const expected = files.filter(f => f !== manifest)
    if (i < 2) expected.push('packages/contracts/index.js','packages/contracts/schema.js')
    const rows = git('show',rev+':'+manifest).toString().trim().split('\n').map(line => line.split('  '))
    assert.deepEqual(rows.map(r=>r[1]).sort(), expected.sort())
    let work = 0, committed = 0
    for (const [hex, f] of rows) {
      const local = readFileSync(f)
      const blob = git('show',rev+':'+f)
      if (sha(local) === hex.toLowerCase()) work++
      if (sha(blob) === hex.toLowerCase()) committed++
      else {
        mismatches++
        console.log('MISMATCH', f, 'manifest', hex, 'blob', sha(blob),
          'local CRLF->LF equals blob', Buffer.from(local.toString().replaceAll('\r\n','\n')).equals(blob))
      }
    }
    console.log(manifest, 'exact coverage', rows.length, 'worktree matches', work, 'commit matches', committed)
    assert.equal(work, rows.length)
  }
  assert.deepEqual([...scope].sort(),changed.sort())
  console.log('Commit scope matches',scope.size,'files including manifests')
  for (const n of [2,3]) {
    let seed
    for (const phase of n === 2 ? ['seed','restart','verify'] : ['control','seed','restart']) {
      const file = 'evidence/v04/M1.'+n+'/'+phase+'.ndjson'
      const rows = readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)
      const steps = rows.filter(r=>r.line?.startsWith('M1'+n+' ')).map(r=>({ms:r.ms,...JSON.parse(r.line.slice(4))}))
      const get = key => steps.find(s=>s.step===key)
      const info = get(n===2?'sessions':'host')
      assert.equal(info.cwd,rows[0].home+'\\work')
      if (phase==='seed') seed=info
      if (phase==='restart'||phase==='verify') {
        assert.deepEqual(info.ids,seed.ids)
        assert.equal(info.cwd,seed.cwd)
      }
      const url = rows.find(r=>r.line?.startsWith('dsh web:'))
      assert(url.line.endsWith('?token=[redacted]'))
      assert(rows.at(-1).announced && !rows.at(-1).failed)
      console.log(file, 'rows', rows.length, 'URL ms',url.ms,'pid',rows.at(-1).pid)
      if (n===2) {
        assert(get('apply-end').ms <= url.ms)
        const {fresh,first,race,peer}=info.ids
        const events=steps.filter(s=>s.step==='workspace/session-deleted').flatMap(s=>s.request.sessionIds)
        assert.deepEqual(events,phase==='seed'?[fresh]:phase==='restart'?[first]:[])
        if (phase==='restart') {
          assert.deepEqual(steps.filter(s=>s.step==='decision'&&s.id===race).map(s=>s.state),['refuse_external','refuse_external'])
          assert.deepEqual(steps.filter(s=>s.step==='decision'&&s.id===first).map(s=>s.state),['active','unknown','unknown','pending_rebind'])
        }
        if (phase==='verify') assert.deepEqual(get('controller.list').listed.sort(),[peer,race].sort())
        console.log(steps.map(s=>s.ms+' '+s.step+' '+(s.state??s.name??s.status??'')).join(' | '))
      } else {
        for (const r of rows.filter(r=>r.label)) {
          const png=readFileSync('evidence/v04/M1.3/'+r.label+'.png')
          console.log(r.label, png.readUInt32BE(16),png.readUInt32BE(20),'button',r.dom.buttons.includes('M13 Groups'),'pane',r.dom.text.includes('M13 fixture group'))
        }
        for (const s of steps.filter(s=>s.events)) {
          const events = s.events.filter(e=>e.type==='turn/end'||e.type==='user/message')
          console.log(s.ms,s.step,events.map(e=>e.i+' '+(e.data?.reason?.kind??e.data?.source?.rpcId??'unprojected')).join(', '))
        }
        if (phase==='restart') console.log('post-publication wait ms',get('published-plus-5s').ms-url.ms)
      }
    }
  }
  console.log('Manifest mismatches against Git blobs', mismatches)
  if (mismatches) process.exitCode = 1
}
