import { describe, expect, it } from 'vitest'
import { escapeHtml, sanitizeFilename, sanitizeUrl } from '../../../src/security/sanitize'

describe('escapeHtml', () => {
    it('escapes all HTML special characters without echoing escapes again', () => {
        expect(escapeHtml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&#039;')
        expect(escapeHtml('<script>alert("x" & \'y\')</script>')).toBe(
            '&lt;script&gt;alert(&quot;x&quot; &amp; &#039;y&#039;)&lt;/script&gt;'
        )
        expect(escapeHtml('&amp;')).toBe('&amp;amp;')
        expect(escapeHtml('&<')).toBe('&amp;&lt;')
    })

    it('returns an empty string unchanged', () => {
        expect(escapeHtml('')).toBe('')
    })
})

describe('sanitizeUrl', () => {
    it('blocks dangerous protocols, including mixed case and surrounding whitespace', () => {
        const dangerous = [
            'javascript:alert(1)',
            'JavaScript:alert(1)',
            ' javascript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'DATA:text/html,hi',
            'vbscript:msgbox(1)',
            '\nvbscript:msgbox(1)\t',
            'java\tscript:alert(1)',
            'java\nscript:alert(1)',
            'java\rscript:alert(1)',
            'java\u0000script:alert(1)',
            ' java\tscript:alert(1)',
            ' \njavascript:alert(1)',
            '\t\nvbscript:msgbox(1)',
        ]

        for (const url of dangerous) {
            expect(sanitizeUrl(url)).toBe('about:blank')
        }
    })

    it('returns safe, mailto, relative and empty values unchanged', () => {
        const safe = [
            'https://example.com/a?b=1#c',
            'http://example.com',
            'mailto:user@example.com',
            '/notes?x=1',
            'relative/path.png',
            '#section',
            '  https://example.com  ',
            '',
        ]

        for (const url of safe) {
            expect(sanitizeUrl(url)).toBe(url)
        }
    })

    it('does not treat non-protocol mentions as dangerous', () => {
        expect(sanitizeUrl('javascript')).toBe('javascript')
        expect(sanitizeUrl('/javascript:alert(1)')).toBe('/javascript:alert(1)')
    })
})

describe('sanitizeFilename', () => {
    it('replaces disallowed characters and collapses repeated dots', () => {
        expect(sanitizeFilename('report 2026/final?.pdf')).toBe('report_2026_final_.pdf')
        expect(sanitizeFilename('a..b...c')).toBe('a.b.c')
        expect(sanitizeFilename('../../etc/passwd')).toBe('._._etc_passwd')
        expect(sanitizeFilename('résumé.pdf')).toBe('r_sum_.pdf')
    })

    it('preserves letters, numbers, dots, underscores and hyphens', () => {
        expect(sanitizeFilename('file-name_v1.2.tar.gz')).toBe('file-name_v1.2.tar.gz')
    })

    it('truncates filenames to 255 characters', () => {
        const sanitized = sanitizeFilename(`${'a'.repeat(300)}.txt`)
        expect(sanitized).toHaveLength(255)
        expect(sanitized).toBe('a'.repeat(255))
    })

    it('returns an empty string unchanged and is idempotent', () => {
        expect(sanitizeFilename('')).toBe('')

        const samples = ['..hidden', 'a//b...c', 'résumé.pdf', 'a..', 'report 2026/final?.pdf', '']
        for (const sample of samples) {
            const once = sanitizeFilename(sample)
            expect(sanitizeFilename(once)).toBe(once)
        }
    })
})
