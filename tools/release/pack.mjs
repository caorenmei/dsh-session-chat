import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(import.meta.dirname, '../..')
const read = file => readFileSync(file, 'utf8')
const pkg = JSON.parse(read(join(root, 'package.json')))
export const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const source = path => read(join(root,path)).replaceAll('\r\n','\n')

export function scratch() {
  mkdirSync(join(root, '.tmp'), {recursive:true})
  return mkdtempSync(join(root, '.tmp/v04-m73-'))
}

// Only ship the local modules reached by the bootstrap imports, the classic
// client and package metadata. Fail closed on additional npm inclusions.
const required = new Set(['package.json','README.md','LICENSE','cordis.patch.yml','src/client/index.js',
  'packages/contracts/package.json','packages/contracts/index.d.ts'])
function visit(path) {
  if (required.has(path)) return
  assert.match(path, /^(?:src\/(?:bootstrap|host)|packages\/contracts)\/[\w/-]+\.js$/)
  assert.doesNotMatch(path, /(?:^|\/)(?:tests?|fixtures?|secrets?|credentials?)(?:\/|\.)|\.test\./i)
  required.add(path)
  const file = join(root,path)
  for (const [, spec] of read(file).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.[^'"]+)['"]/g)) {
    visit(relative(root,resolve(file,'..',spec)).split(sep).join('/'))
  }
}
visit('src/bootstrap/index.js')

export function inventory(paths) {
  assert.deepEqual([...paths].sort(), [...required].sort(), 'unexpected or missing package files')
}

export function verifyTree(dir) {
  const files = readdirSync(dir,{recursive:true,withFileTypes:true}).filter(d => !d.isDirectory()).map(d => {
    assert.ok(d.isFile())
    return relative(dir,join(d.parentPath,d.name)).split(sep).join('/')
  }).sort()
  inventory(files)
  return files.map(path => {
    const sha256 = hash(join(dir,path))
    const expected = source(path)
    assert.equal(sha256,createHash('sha256').update(expected).digest('hex'),path)
    return {path,sha256}
  })
}

function metadata(archive, files) {
  const {name,version,license,engines,exports,dsh} = pkg
  assert.equal(name,'@dsh-groups/plugin')
  assert.equal(pkg.private,true)
  assert.equal(license,'MIT')
  assert.ok(pkg.files.includes('LICENSE'))
  // Pin the complete MIT notice, including the owner and year, with LF line endings.
  assert.equal(createHash('sha256').update(source('LICENSE')).digest('hex'),
    'a3348ef426de9deed0d34470b74943272e06a89f28f69ded0a98231c7bc0375a','unexpected LICENSE')
  assert.match(version,/^\d+\.\d+\.\d+$/)
  assert.ok(engines.node)
  assert.deepEqual(exports,{'.':'./src/bootstrap/index.js','./client':'./src/client/index.js','./package.json':'./package.json'})
  assert.deepEqual(dsh,{bundle:{patch:'./cordis.patch.yml'},client:{platform:'web',inject:[]}})
  assert.equal(read(join(root,dsh.bundle.patch)).replaceAll('\r\n','\n').trimEnd(),
    "- insert:\n    - id: dsh-groups\n      name: '@dsh-groups/plugin'")
  assert.equal(JSON.parse(read(join(root,'packages/contracts/package.json'))).version,version)
  return {name,version,license,engines,exports,dsh,dshTarget:'0.4.0-rc.2',node:process.version,
    artifact:basename(archive),sha256:hash(archive),files}
}

export function checksums(archive) {
  return [archive,join(dirname(archive),'manifest.json')].map(f => hash(f)+'  '+basename(f)+'\n').join('')
}

function npmPack(cwd, destination, dryRun = false) {
  const args = ['pack','--offline','--ignore-scripts','--json']
  if (dryRun) args.push('--dry-run')
  else args.push('--pack-destination', destination)
  const win = process.platform === 'win32'
  const [info] = JSON.parse(execFileSync(win?'cmd.exe':'npm', win?['/d','/c','npm',...args]:args,
    {cwd,encoding:'utf8',windowsHide:true}))
  inventory(info.files.map(f => f.path))
  assert.equal(info.filename,'dsh-groups-plugin-'+pkg.version+'.tgz')
  return info
}

export function pack() {
  const dir = scratch()
  const stage = join(dir,'stage')
  // Check the actual checkout's npm selection before staging LF-only text.
  const selected = npmPack(root,null,true)
  for (const {path} of selected.files) {
    const target = join(stage,path)
    mkdirSync(dirname(target),{recursive:true})
    writeFileSync(target,source(path))
  }
  const info = npmPack(stage,'..')
  const archive = join(dir,info.filename)
  const tar = flag => execFileSync('tar',[flag,archive],{cwd:dir,encoding:'utf8',windowsHide:true}).trimEnd().split(/\r?\n/)
  const entries = tar('-tf')
  inventory(entries.map(path => {
    assert.ok(path.startsWith('package/'))
    return path.slice(8)
  }))
  const listing = tar('-tvf')
  assert.equal(listing.length,entries.length)
  assert.ok(listing.every(line => line.startsWith('-')))
  tar('-xf')
  const tree = join(dir,'package')
  const manifest = metadata(archive,verifyTree(tree))
  writeFileSync(join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
  writeFileSync(join(dir,'SHA256SUMS'),checksums(archive))
  return {dir,archive,tree,manifest}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {archive,manifest} = pack()
  console.log(relative(root,archive),manifest.sha256,manifest.files.length,'verified files')
}
