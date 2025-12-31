import { validate, type Schema, type InferSchema, type ValidationError } from './auto-inference'

export interface Adapter<T> {
    find(id: string): Promise<T | null>
    findMany(filter?: Partial<T>): Promise<T[]>
    create(data: T): Promise<T>
    update(id: string, data: Partial<T>): Promise<T>
    delete(id: string): Promise<boolean>
}

export interface Resource<T> {
    get(id: string): Promise<T>
    list(filter?: Partial<T>): Promise<T[]>
    save(data: unknown): Promise<T>
    patch(id: string, data: Partial<T>): Promise<T>
    remove(id: string): Promise<boolean>
}

export class Invalid extends Error {
    constructor(public errors: ValidationError[]) {
        super('Validation failed')
        this.name = 'Invalid'
    }
}

export function createResource<T extends Schema>(
    schema: T,
    adapter: Adapter<InferSchema<T>>
): Resource<InferSchema<T>> {
    const runValidation = (data: unknown) => {
        const result = validate(data, schema)
        if (!result.valid) throw new Invalid(result.errors)
        return result.data as InferSchema<T>
    }

    return {
        get: async (id) => {
            const item = await adapter.find(id)
            if (!item) throw new Error(`Resource not found: ${id}`)
            return item
        },
        list: (filter) => adapter.findMany(filter),
        save: async (data) => adapter.create(runValidation(data)),
        patch: async (id, data) => adapter.update(id, data as InferSchema<T>),
        remove: (id) => adapter.delete(id)
    }
}

export const setAdapter = () => { throw new Error('setAdapter deprecated') }

export type Form<T> = {
    validate: (data: unknown) => { valid: boolean; errors?: ValidationError[]; data?: T }
    submit: (data: T) => Promise<T>
}
