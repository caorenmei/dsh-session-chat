// Closed JSON records. The same graph supplies runtime guards and TS declarations.
export interface Schema<T = unknown> {
  ts: string
  test(value: unknown): value is T
}
export type Value<S> = S extends Schema<infer T> ? T : never
type Fields = Record<string, Schema>
type Shape<F extends Fields> = { [K in keyof F]: Value<F[K]> }
// A key absent in a closed union branch reads as undefined.
type Keys<T> = T extends unknown ? keyof T : never
type Closed<T, K extends PropertyKey = Keys<T>> = T extends object
  ? T & Partial<Record<Exclude<K, keyof T>, never>> : T

export const definitions: Fields = Object.create(null)
export function define<T>(name: string, shape: Schema<T>, constraint: (value: T) => boolean = () => true): Schema<T> {
  if (Object.hasOwn(definitions, name)) throw Error(name)
  const test = (x: unknown): x is T => shape.test(x) && constraint(x)
  definitions[name] = { ts:shape.ts, test }
  return { ts:name, test }
}

export const string: Schema<string> = {
  ts: 'string',
  test: (x): x is string => typeof x === 'string' && x.trim().length > 0 &&
    !/[\uD800-\uDFFF]/u.test(x)
}
export const nat: Schema<number> = { ts: 'number', test: (x): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 }
export const literal = <const T extends (string | boolean | number | null)[]>(...values: T): Schema<T[number]> => ({
  ts: values.map(x => JSON.stringify(x)).join(' | '),
  test: (x): x is T[number] => values.some(v => v === x)
})
export const union = <T extends Schema[]>(...choices: T): Schema<Closed<Value<T[number]>>> => ({
  ts: choices.map(x => x.ts).join(' | '),
  test: (x): x is Closed<Value<T[number]>> => choices.some(c => c.test(x))
})
export const list = <T>(item: Schema<T>, min = 0, key?: (item: T) => unknown): Schema<T[]> => ({
  ts: 'Array<' + item.ts + '>',
  test: (x): x is T[] => Array.isArray(x) && x.length >= min && Array.from(x).every(item.test)
    && (!key || new Set(x.map(key)).size === x.length)
})
export const object = <R extends Fields, O extends Fields = {}>(required: R, optional?: O): Schema<Shape<R> & Partial<Shape<O>>> => {
  const fields: Fields = { ...required, ...optional }
  return {
    ts: '{ ' + Object.entries(fields).map(([k,v]) =>
      k + (optional && Object.hasOwn(optional,k) ? '?' : '') + ': ' + v.ts).join('; ') + ' }',
    test: (x): x is Shape<R> & Partial<Shape<O>> => x !== null && typeof x === 'object' && !Array.isArray(x)
      && [Object.prototype,null].includes(Object.getPrototypeOf(x))
      && Object.keys(required).every(k => Object.hasOwn(x,k))
      && Object.keys(x).every(k => Object.hasOwn(fields,k) && fields[k].test((x as Record<string, unknown>)[k]))
  }
}
