const net = require('node:net')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const home = process.cwd()
assert.match(home, /[\\/]\.tmp[\\/]v04-m21-[\w-]+$/)
assert.equal(process.env.DSH_HOME, home)
const { version } = require(join(process.env.DSH_INSTALL_DIR, 'package.json'))
assert.equal(version, '0.4.0-rc.2')
console.log('DSH ' + version + ' Electron Node ' + process.version)

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const [options, name] = Array.isArray(args[0]) ? args[0] : args
  const host = typeof options === 'object' ? options.host : name
  if (typeof host === 'string' && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw Error('Nonlocal socket refused')
  }
  return connect.apply(this, args)
}
require('node:module').syncBuiltinESMExports()

// Windows child.kill terminates immediately. Exercise the CLI stop handler.
process.stdin.once('end', () => process.emit('SIGTERM'))
process.stdin.resume()
