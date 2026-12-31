import assert from 'node:assert/strict'
import { copyFileSync, rmSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import test from 'node:test'
import { pack, root, scratch, verifyTree } from '../../tools/release/pack.mjs'
import { add, available, config, isolated, web } from './live.mjs'

const read = file => readFileSync(file,'utf8')
const json = (path,obj) => writeFileSync(path,JSON.stringify(obj))
test('isolated offline DSH manager install and live Web load',{
  skip: !available && !process.env.M71_REQUIRE_DSH && 'requires installed Windows DSH and Chrome'
},async () => {
  const {archive,manifest} = pack()
  const home = scratch()
  console.log(relative(root,archive),manifest.sha256,'DSH_HOME',relative(root,home))
  try {
    const run = isolated(home)
    const {profile} = run
    add(run,archive)
    const metadata = join(profile,'package.json')
    const pkg = JSON.parse(read(metadata))
    const bundles = pkg.dsh.profile.bundles
    const index = bundles.indexOf(manifest.name)
    assert.ok(index >= 0)
    const installed = realpathSync(join(profile,'node_modules',manifest.name))
    assert.ok(installed.startsWith(profile+sep))
    assert.deepEqual(verifyTree(installed),manifest.files)
    console.log('Manager registered',manifest.name,'verified',manifest.files.length,'files at',relative(profile,installed))

    const name = 'm71-local'
    const adapter = join(profile,'node_modules',name)
    mkdirSync(adapter)
    copyFileSync(join(import.meta.dirname,'adapter.js'),join(adapter,'index.js'))
    json(join(adapter,'package.json'),{name,version:'0.0.1',type:'module',
      exports:{'.':'./index.js','./package.json':'./package.json'},dsh:{bundle:{patch:'./cordis.patch.yml'}}})
    writeFileSync(join(adapter,'cordis.patch.yml'),'- insert:\n    - id: m71-local\n      name: m71-local\n')
    bundles.splice(index,0,name)
    pkg.dependencies[name]='0.0.1'
    json(metadata,pkg)
    json(join(profile,'groups-host.json'),config)
    await web(run)
  } finally {
    rmSync(home,{recursive:true,force:true,maxRetries:5})
  }
})
