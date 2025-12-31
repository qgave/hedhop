import { type SerializedValue } from './types'

const REACT_ELEMENT = Symbol.for('react.element')
const CLIENT_REF = Symbol.for('react.client.reference')

interface ReactElementLike {
    $$typeof: symbol
    type?: { $$typeof?: symbol; $$id?: string; name?: string } | string
    props?: unknown
    key?: string | null
}

export class StreamingSerializer {
    private refs = new Map<unknown, number>()
    private nextId = 0

    public *serialize(val: unknown) {
        yield* this.visit(val)
    }

    private *visit(val: unknown): Generator<string> {
        if (val === undefined) return yield '{"k":"u"}'
        if (val === null) return yield '{"k":"l"}'

        if (this.refs.has(val)) {
            return yield `{"k":"@","id":${this.refs.get(val)}}`
        }

        const type = typeof val
        if (type === 'string') return yield `{"k":"s","v":${JSON.stringify(val)}}`
        if (type === 'number') return yield `{"k":"n","v":${val}}`
        if (type === 'boolean') return yield `{"k":"b","v":${val}}`
        if (type === 'bigint') return yield `{"k":"i","v":"${val!.toString()}"}`
        if (type === 'symbol') return yield `{"k":"sym","v":${JSON.stringify((val as symbol).description || '')}}`

        if (type === 'object') {
            const id = this.nextId++
            this.refs.set(val, id)
            return yield* this.visitObject(val as object, id)
        }

        throw new Error(`unknown type: ${type}`)
    }

    private *visitObject(val: object, id: number): Generator<string> {
        if (Array.isArray(val)) {
            yield `{"k":"a","i":${id},"v":[`
            for (let i = 0; i < val.length; i++) {
                if (i > 0) yield ','
                yield* this.visit(val[i])
            }
            yield ']}'
            return
        }

        if (val instanceof Map) {
            yield `{"k":"m","i":${id},"v":[`
            let first = true
            for (const [k, v] of val) {
                if (!first) yield ','
                first = false
                yield '['
                yield* this.visit(k)
                yield ','
                yield* this.visit(v)
                yield ']'
            }
            yield ']}'
            return
        }

        if (val instanceof Set) {
            yield `{"k":"e","i":${id},"v":[`
            let first = true
            for (const v of val) {
                if (!first) yield ','
                first = false
                yield* this.visit(v)
            }
            yield ']}'
            return
        }

        if (val instanceof Date) {
            return yield `{"k":"d","v":"${val.toISOString()}"}`
        }

        if (val instanceof Error) {
            return yield `{"k":"x","v":${JSON.stringify(val.message)},"s":${JSON.stringify(val.stack)}}`
        }

        const react = val as ReactElementLike
        if (react.$$typeof === REACT_ELEMENT) {
            if (typeof react.type === 'object' && react.type?.$$typeof === CLIENT_REF) {
                yield `{"k":"r","id":"${react.type.$$id}","props":`
                yield* this.visit(react.props)
                yield '}'
                return
            }
            const typeName = typeof react.type === 'string'
                ? react.type
                : (react.type?.name ?? 'Unknown')
            const key = JSON.stringify(react.key)
            yield `{"k":"c","type":${JSON.stringify(typeName)},"key":${key},"props":`
            yield* this.visit(react.props)
            yield '}'
            return
        }

        yield `{"k":"o","i":${id},"v":{`
        let first = true
        for (const k in val) {
            if (Object.prototype.hasOwnProperty.call(val, k)) {
                if (!first) yield ','
                first = false
                yield `${JSON.stringify(k)}:`
                yield* this.visit((val as Record<string, unknown>)[k])
            }
        }
        yield '}}'
    }
}

export class Deserializer {
    private refs = new Map<number, unknown>()

    deserialize(val: SerializedValue): unknown {
        switch (val.k) {
            case 'u': return undefined
            case 'l': return null
            case 's': return val.v
            case 'n': return val.v
            case 'b': return val.v
            case 'i': return BigInt(val.v)
            case 'd': return new Date(val.v)
            case 'sym': return Symbol.for(val.v)
            case '@': return this.refs.get(val.id)
            case '$': return Promise.resolve(val.v)
            case 'x': {
                const e = new Error(val.v)
                e.stack = val.s
                return e
            }
        }

        if (val.k === 'a' || val.k === 'm' || val.k === 'e' || val.k === 'o') {
            return this.hydrateComplex(val)
        }

        if (val.k === 'c' || val.k === 'r') {
            return this.hydrateReact(val)
        }

        const exhaustive: never = val
        throw new Error(`unknown kind: ${(exhaustive as { k: string }).k}`)
    }

    private hydrateComplex(val:
        | { k: 'a'; v: SerializedValue[]; i?: number }
        | { k: 'm'; v: [SerializedValue, SerializedValue][]; i?: number }
        | { k: 'e'; v: SerializedValue[]; i?: number }
        | { k: 'o'; v: Record<string, SerializedValue>; i?: number }
    ) {
        const id = val.i
        if (id !== undefined) {
            if (val.k === 'a') this.refs.set(id, [])
            if (val.k === 'm') this.refs.set(id, new Map())
            if (val.k === 'e') this.refs.set(id, new Set())
            if (val.k === 'o') this.refs.set(id, {})
        }

        if (val.k === 'a') {
            const arr: unknown[] = id !== undefined ? this.refs.get(id) as unknown[] : []
            val.v.forEach(v => arr.push(this.deserialize(v)))
            return arr
        }

        if (val.k === 'm') {
            const map = id !== undefined ? this.refs.get(id) as Map<unknown, unknown> : new Map()
            val.v.forEach(([k, v]) => map.set(this.deserialize(k), this.deserialize(v)))
            return map
        }

        if (val.k === 'e') {
            const set = id !== undefined ? this.refs.get(id) as Set<unknown> : new Set()
            val.v.forEach(v => set.add(this.deserialize(v)))
            return set
        }

        const objVal = val as { k: 'o'; v: Record<string, SerializedValue>; i?: number }
        const obj: Record<string, unknown> = id !== undefined ? this.refs.get(id) as Record<string, unknown> : {}
        for (const k in objVal.v) obj[k] = this.deserialize(objVal.v[k])
        return obj
    }

    private hydrateReact(val:
        | { k: 'r'; id: string; props: SerializedValue }
        | { k: 'c'; type: string; props: SerializedValue; key: string | null }
    ) {
        if (val.k === 'r') {
            return {
                $$typeof: REACT_ELEMENT,
                type: { $$typeof: CLIENT_REF, $$id: val.id },
                props: this.deserialize(val.props)
            }
        }

        return {
            $$typeof: REACT_ELEMENT,
            type: val.type,
            key: val.key,
            ref: null,
            props: this.deserialize(val.props),
        }
    }
}
