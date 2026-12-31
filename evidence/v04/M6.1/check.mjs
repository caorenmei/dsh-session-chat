import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const dir = 'evidence/v04/M6.1'
const manifest = dir + '/SHA256SUMS'
const paths = ['package.json','cordis.patch.yml','packages/contracts/index.js','packages/contracts/schema.js',
  'spikes/v04/integration/local.cjs','spikes/v04/integration/cordis.patch.yml','evidence/v04/M4.2/SHA256SUMS',
  'pnpm-workspace.yaml','scripts/build.mjs','tests/bootstrap/bootstrap.test.mjs',
  'tests/review/G5-e2e-probes.mjs','tests/review/G5-final-grant.mjs','tests/review/G4-rereview-probes.mjs',
  'tests/host/messaging/fixture.js','evidence/v04/M4.1/SHA256SUMS',
  'tests/host/dispatch/recovery.test.js','tests/host/dispatch/fixture.js',
  ...[dir,'src/bootstrap','src/client','tests/client','src/host','tests/e2e','tests/integration'].flatMap(root =>
    readdirSync(root,{recursive:true,withFileTypes:true}).filter(e => e.isFile()).map(e =>
      (e.parentPath+'/'+e.name).replaceAll('\\','/')))]
const lf = path => readFileSync(path,'utf8').replaceAll('\r\n','\n')
const hashes = paths.sort().filter(p => p !== manifest).map(path =>
  createHash('sha256').update(path.endsWith('.png') ? readFileSync(path) : lf(path)).digest('hex')+'  '+path+'\n').join('')
if (process.argv.includes('--write')) writeFileSync(manifest,hashes)
else assert.equal(lf(manifest),hashes)
console.log(hashes.trim().split('\n').length,'files SHA-256',process.argv.includes('--write')?'indexed':'verified')
