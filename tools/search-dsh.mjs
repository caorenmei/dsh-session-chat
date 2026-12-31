// Read-only search helper for the installed DSH packages.
// Usage: ELECTRON_RUN_AS_NODE=1 "<dsh-node>" tools/search-dsh.mjs <regex> [package-name-filter]
import fs from 'node:fs'
import path from 'node:path'

const pattern = new RegExp(process.argv[2] ?? '.', 'i')
const packageFilter = new RegExp(process.argv[3] ?? '.', 'i')
const sourceRoot = path.resolve(process.env.DSH_INSTALL_DIR, '..', '..', '@deepseek-ai')
const maxFileBytes = 1_500_000
const maxHits = 120
let hits = 0

function walk(directory, depth = 0) {
  if (depth > 5) return
  let entries
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      walk(target, depth + 1)
      continue
    }
    if (!/\.(ts|tsx|js|mjs)$/.test(entry.name)) continue
    try {
      if (fs.statSync(target).size > maxFileBytes) continue
    } catch {
      continue
    }
    const text = fs.readFileSync(target, 'utf8')
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index++) {
      if (!pattern.test(lines[index])) continue
      console.log(`${path.relative(sourceRoot, target)}:${index + 1}: ${lines[index].trim().slice(0, 260)}`)
      if (++hits >= maxHits) {
        console.log(`... stopped after ${maxHits} hits`)
        process.exit(0)
      }
    }
  }
}

for (const name of fs.readdirSync(sourceRoot)) {
  if (!packageFilter.test(name)) continue
  walk(path.join(sourceRoot, name))
}
console.log(`-- ${hits} hit(s) --`)
