import * as fc from 'fast-check'

type Property = fc.Property<unknown>

const parsePositiveInt = (value: string | undefined): number | undefined => {
    if (!value || !/^\d+$/.test(value)) return undefined
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

export const propertyRuns = (): number =>
    parsePositiveInt(process.env.FC_RUNS) ?? (process.env.CI ? 500 : 100)

export const propertySeed = (): number | undefined =>
    parsePositiveInt(process.env.FC_SEED)

/** fast-check with CI budgets and optional seed replay (FC_SEED/FC_RUNS); failures print the counterexample and seed. */
export const assertProperty = async (property: Property): Promise<void> => {
    const seed = propertySeed()
    await fc.assert(property, {
        numRuns: propertyRuns(),
        ...(seed === undefined ? {} : { seed }),
    })
}
