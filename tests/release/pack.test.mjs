import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { pack, hash, inventory, root } from '../../tools/release/pack.mjs'

const read = path => readFileSync(path,'utf8')
const first = pack()
const {dir,tree,manifest,archive} = first

test('npm pack repeats exactly and both sidecar hashes match', () => {
  const second = pack()
  assert.deepEqual(second.manifest,manifest)
  const file = join(dir,'manifest.json')
  assert.deepEqual(JSON.parse(read(file)),manifest)
  assert.equal(read(join(dir,'SHA256SUMS')),hash(archive)+'  '+manifest.artifact+'\n'+hash(file)+'  manifest.json\n')
  assert.equal(hash(archive),manifest.sha256)
  const pkg = JSON.parse(read(join(tree,'package.json')))
  for (const key of ['name','version','license','exports','engines','dsh']) assert.deepEqual(manifest[key],pkg[key])
  assert.equal(manifest.files.length,42)
  assert.equal(pkg.license,'MIT')
  assert.ok(pkg.files.includes('LICENSE'))
  assert.match(read(join(tree,'LICENSE')), /^MIT License\n\nCopyright \(c\) 2026 caorenmei\n/)
  assert.equal(manifest.dshTarget,'0.4.0-rc.2')
  console.log(archive,manifest.sha256,manifest.files.length,'files')
})

test('inventory rejects missing runtime, duplicates and non-product or private files', () => {
  const paths = manifest.files.map(({path}) => path)
  for (const path of ['LICENSE','src/host/integration/index.js','packages/contracts/schema.js','src/client/index.js']) {
    assert.throws(() => inventory(paths.filter(p => p !== path)))
  }
  for (const extra of ['tests/a.js','evidence/data','spikes/probe','.tmp/home','.npmrc','.env',
    'src/host/identity/private.pem','packages/contracts/contracts.test.js','../escape','package.json']) {
    assert.throws(() => inventory([...paths,extra]))
  }
  assert.equal(manifest.version,JSON.parse(read(join(root,'package.json'))).version)
})

test('extracted Host, integration, contracts and Web factory load from tar', async () => {
  const load = path => import(pathToFileURL(join(tree,path)))
  const pkg = JSON.parse(read(join(tree,'package.json')))
  assert.equal(typeof (await load(pkg.exports['.'])).apply,'function')
  assert.equal(typeof (await load('src/host/integration/index.js')).initialize,'function')
  assert.equal(typeof (await load('packages/contracts/index.js')).is,'function')
  const entries = []
  runInNewContext(read(join(tree,pkg.exports['./client'])),{
    window:{__ModuleLoader__:{load:entry => entries.push(entry)}}
  })
  assert.equal(entries.length,1)
  assert.equal(entries[0].id,pkg.name)
  assert.equal(typeof entries[0].factory().apply,'function')
})
