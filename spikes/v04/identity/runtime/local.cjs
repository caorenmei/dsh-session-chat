// CLI preload. Restrict Node socket hostnames for the local adapter test.
const net = require('node:net')
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const [target, name] = Array.isArray(args[0]) ? args[0] : args
  const host = typeof target === 'object' ? target.host : name
  if (typeof host === 'string' && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('M1.1 refused non-local socket')
  }
  return connect.apply(this, args)
}
require('node:module').syncBuiltinESMExports()
