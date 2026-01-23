import { describe, expect, it } from 'vitest'
import { hasUseClientDirective } from '../../../src/shared/utils/client-directive'

describe('hasUseClientDirective', () => {
    it.each([
        "'use client'",
        '"use client";\nexport const x = 1',
        "  \n// leading comment\n/* block */ 'use client'\nexport default null",
        "'use strict'; 'use client'; export const x = 1",
        "'use strict'\n'use client'\nimport './x'",
        "\uFEFF'use client'\nexport default null",
        "#!/usr/bin/env node\n'use client'\nexport default null",
        "\uFEFF#!/usr/bin/env node\r\n'use client'\nexport default null",
        "// leading comment\n'use client'",
        "'use client' // trailing comment",
        "/*\nmultiline\n*/ 'use client'",
    ])('detects a top-level directive in %j', (source) => {
        expect(hasUseClientDirective(source)).toBe(true)
    })

    it.each([
        "import './x'\n'use client'",
        "const x = 'use client'",
        "// 'use client'\nexport default null",
        "/* 'use client' */\nexport default null",
        "'use client'.length",
        "{ 'use client' }",
        "'use\\x20client'",
        "'use client' + 'x'",
    ])('rejects non-directive occurrence %j', (source) => {
        expect(hasUseClientDirective(source)).toBe(false)
    })

    it.each([
        "'use client",
        "\"use client",
        "'use client\nexport default null",
        "'use client\\\n'",
        "'use clien\\\nt'",
        "'use client\\''",
        "'use clien\\t'",
        "// trailing comment",
        "/* unterminated comment",
        "/* unterminated\ncomment",
        "'use strict' // trailing comment",
    ])('rejects malformed or escaped literal %j', (source) => {
        expect(hasUseClientDirective(source)).toBe(false)
    })
})
