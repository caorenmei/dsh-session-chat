// Closed JSON records. The same graph supplies runtime guards and TS declarations.
export const definitions = Object.create(null)
export function define(name, shape, constraint = () => true) {
  if (Object.hasOwn(definitions, name)) throw Error(name)
  definitions[name] = { ts:shape.ts, test:x => shape.test(x) && constraint(x) }
  return { ts:name, test:definitions[name].test }
}

export const string = {
  ts: 'string',
  test: x => typeof x === 'string' && x.trim().length > 0 &&
    !/[\uD800-\uDFFF]/u.test(x)
}
export const nat = { ts: 'number', test: x => Number.isSafeInteger(x) && x >= 0 }
export const literal = (...values) => ({
  ts: values.map(x => JSON.stringify(x)).join(' | '),
  test: x => values.includes(x)
})
export const union = (...choices) => ({
  ts: choices.map(x => x.ts).join(' | '),
  test: x => choices.some(c => c.test(x))
})
export const list = (item, min = 0, key) => ({
  ts: 'Array<' + item.ts + '>',
  test: x => Array.isArray(x) && x.length >= min && Array.from(x).every(item.test)
    && (!key || new Set(x.map(key)).size === x.length)
})
export const object = (required, optional = {}) => {
  const fields = { ...required, ...optional }
  return {
    ts: '{ ' + Object.entries(fields).map(([k,v]) =>
      k + (Object.hasOwn(optional,k) ? '?' : '') + ': ' + v.ts).join('; ') + ' }',
    test: x => x !== null && typeof x === 'object' && !Array.isArray(x)
      && [Object.prototype,null].includes(Object.getPrototypeOf(x))
      && Object.keys(required).every(k => Object.hasOwn(x,k))
      && Object.keys(x).every(k => Object.hasOwn(fields,k) && fields[k].test(x[k]))
  }
}

