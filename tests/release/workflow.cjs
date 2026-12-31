const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

// Run with the bundled Electron in Node mode, using its offline YAML parser.
const yaml = require(resolve(process.execPath,'../resources/app.asar/dsh/node_modules/yaml'))
const {on,permissions,jobs} = yaml.parse(readFileSync('.github/workflows/release.yml','utf8'))
assert.deepEqual(Object.keys(on),['push','pull_request','workflow_dispatch'])
assert.deepEqual(permissions,{contents:'read'})
assert.deepEqual(jobs.verify.steps.filter(step => step.run).map(step => step.run),[
  'npm run build','npm run check','npm test','node --test tests/release/pack.test.mjs'
])
console.log('Workflow YAML parsed. Triggers, read permission and four commands verified locally.')
