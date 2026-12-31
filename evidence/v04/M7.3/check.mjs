import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { ci, manifest, passed, read, verifyIndex, walk } from '../M7.1/check.mjs'

const dir = 'evidence/v04/M7.3'
const log = name => read(dir+'/'+name)
const manifestHash = createHash('sha256').update(read('evidence/v04/M7.1/manifest.json')).digest('hex')
for (const file of ['manifest.json','artifact.sha256']) {
  assert.deepEqual(readFileSync(dir+'/'+file),readFileSync('evidence/v04/M7.1/'+file))
}
const {artifact,sha256,name,version} = manifest
const regression = log('regress.txt')
assert.ok(regression.startsWith('>>> node tests/release/regress.mjs\nFresh archive '))
assert.ok(regression.split('\n')[1].endsWith(artifact+' '+sha256))
passed(regression,9)

const summary = JSON.parse(log('desktop/summary.json'))
assert.equal(summary.result,'PASS')
assert.deepEqual(summary.candidate,{artifact,sha256,files:42})
assert.equal(summary.archive,'.tmp/release-v0.4.0/downloaded/'+artifact)
const release = 'https://github.com/caorenmei/dsh-ai-group/releases/tag/v0.4.0'
const assets = log('release-asset.txt')
for (const line of ['release '+release,'tag v0.4.0','target '+ci.headSha,'draft false','prerelease false',
  'asset '+artifact+' 83634 '+sha256,'asset manifest.json 6445 '+manifestHash,
  'asset SHA256SUMS 174 c20d820adc91226ccfd77bd50923858bed744f7788451d0b9bc55f9ef09b162c',
  'downloaded .tmp/release-v0.4.0/downloaded/'+artifact+' '+sha256]) assert.ok(assets.includes(line),line)
for (const install of [summary.install,summary.finalInstall,summary.refusalInstall]) {
  assert.deepEqual(install,{name,version,files:42,sha256,registrations:1})
}
const launches = summary.launches
assert.deepEqual(launches.map(l=>l.name),['init','core','restart','disable','cold-disabled',
  'cold-enabled','refusal-init','refusal'])
const desktopFiles = ['desktop/summary.json']
for (const launch of launches) {
  assert.equal(launch.desktop,manifest.dshTarget)
  assert.equal(launch.passed,true)
  assert.equal(launch.stopped,true)
  assert.equal(launch.taskkill,0)
  for (const stream of ['stdout','stderr']) {
    assert.equal(launch[stream],launch.name+'.'+stream+'.txt')
    const path = 'desktop/'+launch[stream]
    desktopFiles.push(path)
    const output = log(path)
    assert.ok(output.trim(),path)
    assert.doesNotMatch(output,/token=(?!\[redacted\](?:$|[\s&"']))/i,path)
  }
}
assert.deepEqual(walk(dir+'/desktop').sort(),desktopFiles.map(p=>dir+'/'+p).sort())
assert.doesNotMatch(log('desktop/summary.json'),/token=/i)
const [init,core,restart,disable,cold,enabled,refusalInit,refusal] = launches
assert.ok(init.initialized && refusalInit.initialized)
assert.deepEqual(core.initial,{entry:true,panel:true,empty:true,group:false})
assert.equal(core.empty,'no_groups')
assert.deepEqual(core.marker,{format:'groups-fresh-v1',version})
assert.equal(core.saved.body,'desktop acceptance')
assert.equal(core.saved.role,'admin')
for (const field of ['groupId','admin','messageId','deliveryId']) assert.ok(core.saved[field])
assert.deepEqual(core.stoppedInbox,{rows:1,recipient:core.saved.admin,deliveryId:core.saved.deliveryId,status:'queued'})
assert.deepEqual(summary.restart,{provision:false,keyUnchanged:true,configUnchanged:true})
assert.notEqual(core.instance,restart.instance)
for (const launch of [core,restart,disable,cold,enabled]) {
  assert.ok(launch.instance)
  assert.equal(launch.http,200)
  assert.equal(launch.status,'ready')
  assert.deepEqual(launch.ui,{entry:true,panel:true,empty:false,group:true})
  assert.deepEqual(launch.saved,core.saved)
  assert.deepEqual(launch.stoppedInbox,core.stoppedInbox)
}
for (const state of [disable.afterDisable,cold.beforeEnable]) assert.deepEqual(state,{handle:false,tools:[]})
for (const [launch,http] of [[disable,405],[cold,503]]) {
  assert.deepEqual(launch.disabled,{http,entry:false,panel:false,empty:false,group:false})
}
assert.deepEqual(enabled.enabled,cold.afterEnable)
assert.equal(enabled.enabled.handle,true)
assert.equal(enabled.enabled.tools.length,8)
assert.equal(new Set(enabled.enabled.tools).size,8)
assert.equal(refusal.hostDisposed,true)
assert.equal(refusal.http,405)
assert.equal(summary.refusal.marker,false)
assert.match(summary.refusal.before['store/host.sqlite'],/^[a-f0-9]{64}$/)
assert.deepEqual(summary.refusal.before,summary.refusal.after)

const cleanup = log('cleanup.txt')
assert.match(cleanup,/^Matching test processes \(v04-desktop- plus six alphanumerics or recorded PID\): 0\.$/m)
assert.equal(summary.cleanup.length,2)
assert.equal(new Set(summary.cleanup.map(c=>c.home)).size,2)
assert.deepEqual(summary.cleanup.flatMap(c=>c.pids),launches.map(l=>l.pid))
for (const home of summary.cleanup) {
  assert.match(home.home,/^v04-desktop-[A-Za-z0-9]{6}$/)
  assert.equal(home.removed,true)
  assert.deepEqual(home.remaining,[])
  assert.ok(cleanup.includes(home.home+' removed=True remaining=[] exists=False'))
  assert.ok(!existsSync(resolve('.tmp',home.home)))
}

const docs = ['docs/v0.4/user/guide.md','docs/v0.4/release/release-notes.md']
const report = dir+'/README.md'
for (const file of [...docs,report,'evidence/v04/M7.1/README.md']) {
  const body = read(file)
  assert.ok(body.includes(ci.url) && body.includes('9d6c65e') && body.includes(release) && body.includes(sha256))
  if (docs.includes(file)) {
    assert.ok(body.includes('已发布'))
    assert.ok(body.includes('](../../../'+report+')'))
  }
  for (const [,path] of body.matchAll(/\]\(([^)]+)\)/g)) {
    if (path.startsWith('https://')) {
      assert.ok(path.startsWith('https://github.com/caorenmei/dsh-ai-group'),path)
    } else assert.ok(existsSync(resolve(dirname(file),path)),path)
  }
  assert.doesNotMatch(body,/simulat|upgrade (?:acceptance|pass|verified)|升级验收通过/i)
  assert.doesNotMatch(body,/(?:尚)?未发布\s*GitHub Release/i,file)
}
assert.ok(read(docs[0]).includes('已通过 GitHub Release 发布'))
assert.ok(read(docs[1]).includes(sha256))
assert.ok(read(report).includes(sha256) && read(report).includes('](desktop/summary.json)'))
assert.doesNotMatch(read('README.md'),/\]\((?!https?:)/)
for (const file of ['simulated.json','live.txt','results.txt','cleanup.ps1']) assert.ok(!existsSync(dir+'/'+file))
verifyIndex(dir,[...walk(dir),...docs,'tests/host/dispatch/fixture.js','tests/integration/live.test.js',
  'tests/review/G5-r2-grant.mjs'],process.argv.includes('--write'))
console.log('Desktop PASS: 8 launches, 2 cleanups, unchanged refused store, 9/9 extracted regressions')
