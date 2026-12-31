import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { pack, root, scratch, verifyTree } from '../../tools/release/pack.mjs'

const {archive,manifest} = pack()
const dir = scratch()
try {
  console.log('Fresh archive',relative(root,archive),manifest.sha256)
  execFileSync('tar',['-xf',archive],{cwd:dir,windowsHide:true})
  const cwd = join(dir,'package')
  assert.deepEqual(verifyTree(cwd),manifest.files)
  const tests = ['tests/review/G5-r2-grant.mjs','tests/integration/live.test.js']
  for (const file of [...tests,'tests/host/dispatch/fixture.js']) {
    mkdirSync(dirname(join(cwd,file)),{recursive:true})
    copyFileSync(join(root,file),join(cwd,file))
  }
  execFileSync(process.execPath,['--test',...tests],{cwd,stdio:'inherit',windowsHide:true})
} finally {
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
