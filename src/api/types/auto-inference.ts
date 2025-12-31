import { z } from 'zod'

export type Schema = Record<string, Field>;

export interface Field {
    type: 'string' | 'number' | 'boolean' | 'date' | 'array' | 'object' | 'email' | 'url' | 'uuid';
    optional?: boolean;
    nullable?: boolean;
    default?: unknown;
    min?: number;
    max?: number;
    pattern?: RegExp;
    enum?: readonly unknown[];
    items?: Field;
    properties?: Schema;
    [key: string]: unknown;
}

export type ValidationError = { field: string; message: string; code: string };

export type ValidationResult<T = unknown> = {
    valid: boolean;
    errors: ValidationError[];
    data?: T;
};

export type InferSchema<T extends Schema> = {
    [K in keyof T]: InferField<T[K]>
};

type InferField<F extends Field> =
    F['optional'] extends true ? (InferType<F> | undefined) :
    InferType<F>;

type InferType<F extends Field> =
    F['nullable'] extends true ? (BaseType<F> | null) : BaseType<F>;

type BaseType<F extends Field> =
    F['type'] extends 'string' | 'email' | 'url' | 'uuid' ? string :
    F['type'] extends 'number' ? number :
    F['type'] extends 'boolean' ? boolean :
    F['type'] extends 'date' ? Date :
    F['type'] extends 'array' ? (F['items'] extends Field ? Array<InferField<F['items']>> : unknown[]) :
    F['type'] extends 'object' ? (F['properties'] extends Schema ? InferSchema<F['properties']> : Record<string, unknown>) :
    unknown;

const BASE_VALIDATORS: Record<string, (f: Field) => z.ZodTypeAny> = {
    string: (f) => {
        let s = z.string();
        if (f.email) s = s.email();
        if (f.url) s = s.url();
        if (f.uuid) s = s.uuid();
        if (f.min !== undefined) s = s.min(f.min);
        if (f.max !== undefined) s = s.max(f.max);
        if (f.pattern) s = s.regex(f.pattern);
        if (f.enum) return z.enum(f.enum as [string, ...string[]]);
        return s;
    },
    email: (f) => {
        let s = z.string().email();
        if (f.min !== undefined) s = s.min(f.min);
        if (f.max !== undefined) s = s.max(f.max);
        return s;
    },
    url: (f) => {
        let s = z.string().url();
        if (f.min !== undefined) s = s.min(f.min);
        if (f.max !== undefined) s = s.max(f.max);
        return s;
    },
    uuid: () => z.string().uuid(),
    number: (f) => {
        let n = z.number();
        if (f.min !== undefined) n = n.min(f.min);
        if (f.max !== undefined) n = n.max(f.max);
        return n;
    },
    boolean: () => z.boolean(),
    date: () => z.date().or(z.string().pipe(z.coerce.date())),
    array: (f) => {
        const itemSchema = f.items ? fieldToZod(f.items) : z.unknown();
        let a = z.array(itemSchema);
        if (f.min !== undefined) a = a.min(f.min);
        if (f.max !== undefined) a = a.max(f.max);
        return a;
    },
    object: (f) => {
        if (f.properties) {
            return schemaToZod(f.properties);
        }
        return z.object({}).passthrough();
    }
};

function fieldToZod(field: Field): z.ZodTypeAny {
    let validator = BASE_VALIDATORS[field.type]?.(field) ?? z.unknown();

    if (field.nullable) validator = validator.nullable();
    if (field.optional) validator = validator.optional();
    if (field.default !== undefined) validator = validator.default(field.default);

    return validator;
}

function schemaToZod(schema: Schema): z.ZodObject<any> {
    const shape: Record<string, z.ZodTypeAny> = {};
    for (const [key, field] of Object.entries(schema)) {
        shape[key] = fieldToZod(field);
    }
    return z.object(shape);
}

const schemaCache = new WeakMap<Schema, z.ZodObject<any>>();
const namedSchemas = new Map<string, Schema>();

export function defineSchema<T extends Schema>(name: string, schema: T): T & { __name: string } {
    namedSchemas.set(name, schema);
    schemaCache.set(schema, schemaToZod(schema));
    return Object.assign({}, schema, { __name: name });
}

function issueCode(issue: z.ZodIssue): string {
    const code = issue.code as string

    if (code === 'invalid_type') {
        const received = (issue as any).received;

        if (received === 'undefined' || issue.message.includes('received undefined')) return 'REQUIRED';
        if (received === 'null' || received === null || issue.message.includes('received null')) return 'NOT_NULLABLE';

        return 'TYPE';
    }

    if (code === 'invalid_string' || code === 'invalid_format') {
        const validation = (issue as any).validation || (issue as any).format;
        if (validation === 'email') return 'EMAIL';
        if (validation === 'url') return 'URL';
        if (validation === 'uuid') return 'UUID';
        if (validation === 'regex') return 'PATTERN';
    }

    if (code === 'too_small' || code === 'too_big') {
        return 'RANGE';
    }

    if (code === 'invalid_enum_value' || code === 'invalid_value') {
        return 'ENUM';
    }

    if (code === 'invalid_date' || code === 'invalid_union') {
        return 'DATE';
    }

    return code.toUpperCase();
}


export function validate<T extends Schema>(data: unknown, schema: T, prefix = ''): ValidationResult<InferSchema<T>> {
    let zodSchema = schemaCache.get(schema);
    if (!zodSchema) {
        zodSchema = schemaToZod(schema);
        schemaCache.set(schema, zodSchema);
    }

    const result = zodSchema.safeParse(data);

    if (result.success) {
        return {
            valid: true,
            errors: [],
            data: result.data as InferSchema<T>
        };
    }

    return {
        valid: false,
        errors: result.error.issues.map(issue => ({
            field: prefix ? `${prefix}.${issue.path.join('.')}` : issue.path.join('.'),
            message: issue.message,
            code: issueCode(issue)
        }))
    };
}

export const getSchema = (name: string) => namedSchemas.get(name);
export const hasSchema = (name: string) => namedSchemas.has(name);
export const listSchemas = () => [...namedSchemas.keys()];
export const clearSchemas = () => {
    namedSchemas.clear();
};

export function registerValidator(_type: string, _fn: unknown) {
    console.warn('[Framework] registerValidator is deprecated.');
}
