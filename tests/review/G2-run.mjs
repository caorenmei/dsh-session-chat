import {spawnSync} from 'node:child_process'
const commands=['git status --short','git log --name-status --oneline 6ceb9b3..HEAD',
  'node --run build','node --run test','node --run check','node scripts/m21-inventory.mjs',
  'node --test tests/host/store','node --test tests/host/identity',
  'node --test --test-reporter=spec tests/host/access tests/host/tools',
  ...[2,3,4].map(i=>'node evidence/v04/M2.'+i+'/check.mjs'),
  'node tests/review/G2-probes.mjs','git diff --exit-code HEAD','git status --short']
for(const cmd of commands){
  console.log('\n$ '+cmd)
  const [exe,...args]=cmd.split(' ')
  const p=spawnSync(exe,args,{windowsHide:true,timeout:90000})
  process.stdout.write(p.stdout)
  process.stdout.write(p.stderr)
  console.log('exit',p.status)
  if(p.status!==0)process.exitCode=1
}
