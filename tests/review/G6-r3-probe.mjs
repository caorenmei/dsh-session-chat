import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync, readdirSync, mkdirSync, writeFileSync, mkdtempSync, realpathSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

// From repository root, supply a scratch directory containing download/{all three assets}.
const scratch = realpathSync.native(process.argv[2])
assert.match(scratch,/[/\\]\.tmp[/\\]g6-r3-[\w-]+$/)
const dir = mkdtempSync(join(scratch,'probe-'))
const read = p => readFileSync(p,'utf8')
const hash = p => createHash('sha256').update(readFileSync(p)).digest('hex')
const asset = name => join(scratch,'download',name)
const tgz = 'dsh-groups-plugin-0.4.0.tgz'
const sha = 'dfbf7852655ed9387ad928086a99a754cbb3a24a83edefef77504614ecd1e7da'
assert.equal(hash(asset(tgz)),sha)
assert.equal(read(asset('SHA256SUMS')),[tgz,'manifest.json'].map(n=>hash(asset(n))+'  '+n+'\n').join(''))
for (const n of [tgz,'manifest.json','SHA256SUMS']) console.log(n,hash(asset(n)))
const m = JSON.parse(read(asset('manifest.json')))
assert.equal(m.sha256,sha)
for (const stage of ['M7.1','M7.3']) assert.equal(hash(asset('manifest.json')),hash('evidence/v04/'+stage+'/manifest.json'))
const tar = flag=>execFileSync('tar',[flag,asset(tgz)],{cwd:dir,encoding:'utf8',windowsHide:true}).trimEnd().split(/\r?\n/)
const names = m.files.map(f=>f.path).sort()
assert.equal(names.length,42)
assert.deepEqual(names,[...JSON.parse(read('package.json')).files,'package.json','README.md'].sort())
assert.deepEqual(tar('-tf').sort(),names.map(n=>'package/'+n))
assert.ok(tar('-tvf').every(l=>l.startsWith('-')))
tar('-xf')
const tree = join(dir,'package')
for (const {path,sha256} of m.files) {
  assert.equal(hash(join(tree,path)),sha256,path)
  for (const rev of ['HEAD','9d6c65ea01b1734e4ddfcae1e8ea063170dfd5dc']) {
    const blob = execFileSync('git',['show',rev+':'+path],{windowsHide:true})
    assert.equal(createHash('sha256').update(blob).digest('hex'),sha256,path)
  }
  assert.doesNotMatch(read(join(tree,path)),/m73-control|DSH_DESKTOP_ARCHIVE|M73|m71-local/)
  console.log('OK',path,sha256)
}
const d = 'evidence/v04/M7.3/desktop/'
const logs = readdirSync(d).filter(n=>n.endsWith('.txt'))
const data = logs.map(n=>read(d+n)).join('\n')
assert.equal(logs.length,16)
assert.doesNotMatch(data,/token=(?!\[redacted\])|bearer |authorization:|api[_-]?key|private key|password|cookie:/i)
console.log('Desktop logs',logs.length,'redacted tokens',data.match(/token=\[redacted\]/g)?.length)
const load = n => import(pathToFileURL(join(tree,'src/host/integration',n+'.js')))
const {runtimeDirectory,initialize} = await load('index')
const sdk = join(dir,'sdk')
const install = join(sdk,'dsh')
mkdirSync(install,{recursive:true})
const argv = ['app',join(sdk,'dsh-desktop-host/lib/main.js')]
assert.throws(()=>runtimeDirectory({},argv))
writeFileSync(join(install,'package.json'),'{"name":"@deepseek-ai/dsh"}')
assert.equal(runtimeDirectory({},argv),install)
assert.equal(runtimeDirectory({DSH_INSTALL_DIR:install},[]),install)
process.env.DSH_INSTALL_DIR = install
for (const n of ['dsh-agent','dsh-tools']) {
  const lib = join(sdk,n,'lib')
  mkdirSync(lib,{recursive:true})
  writeFileSync(join(lib,'index.js'),'export const installModelSelection = ()=>{}, defineTool = ()=>{}')
}
const {testFixture} = JSON.parse(read(d+'summary.json'))
const signal = new AbortController().signal
for (const marker of [null,'{}','{"format":"groups-fresh-v1","version":"0.3.0"}']) {
  const profile = mkdtempSync(join(dir,'profile-'))
  const store = join(profile,'groups-v04/store')
  mkdirSync(store,{recursive:true})
  writeFileSync(join(store,'host.sqlite'),'fixture')
  writeFileSync(join(profile,'groups-host.json'),JSON.stringify({...testFixture,provision:true}))
  if (marker) writeFileSync(join(store,'../clean-install.json'),marker)
  const snapshot = ()=>readdirSync(profile,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>[f.name,hash(join(f.parentPath,f.name))])
  const before = snapshot()
  await assert.rejects(initialize({baseUrl:pathToFileURL(profile).href,workspaceRegistry:{list:()=>[]}},
    {signal,resolveStandardPreset:async()=>{}}),/unsupported_store/)
  assert.deepEqual(snapshot(),before)
}
console.log('PASS runtime directory and missing, malformed, wrong-version markers refused unchanged (stub SDK)')
const {local} = await load('local')
const agent = {id:'a',session:{id:'a'}}
const workspace = {id:'w',sessionIds:['a']}
const writes = []
let policy = {mode:'read-only'}
const ctx = {baseUrl:'fixture',workspaceRegistry:{list:()=>[workspace],resolveBySession:()=>workspace,
  environments:{mainDirectory:()=>dir}},agents:new Map([['a',agent]]),
  workingDirectory:{host:()=>undefined,get:()=>dir},
  get:n=>n==='sandboxPolicy' && {resolve:({session})=>{assert.equal(session,agent.session);return policy}},
  fs:{sandboxMode:'workspace-write',resolve:p=>p,processPath:p=>p,stat:p=>p===dir?{type:'directory'}:null,
    contains:(r,p)=>p.startsWith(r),writeBytes:(...args)=>writes.push(args)}}
const ports = local(ctx,'profile',null,{},signal)
assert.throws(()=>ports.canonical('unregistered'))
const files = await ports.files(ports.canonical('w'),{binding:{sessionId:'a'}})
const write = ()=>files.writeAtomic('g-61/members/61.md',Buffer.from('fixture'),null)
await assert.rejects(write())
assert.equal(writes.length,0)
policy = {mode:'workspace-write'}
assert.equal(await write(),true)
assert.equal(writes[0][4],policy)
console.log('PASS unregistered workspace rejected, bound read-only denied and exact workspace-write policy forwarded (stub DSH)')

