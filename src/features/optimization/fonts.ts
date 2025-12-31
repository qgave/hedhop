export interface FontDescriptor {
    family: string
    weight?: number | string
    style?: 'normal' | 'italic'
    display?: 'auto' | 'block' | 'swap' | 'fallback' | 'optional'
    src: string | string[]
    unicodeRange?: string
}

export interface SubsetOptions {
    unicodeRange?: string
    formats?: ('woff2' | 'woff' | 'ttf' | 'eot')[]
}

interface FontFaceParams {
    family: string
    weight?: number | string
    style?: string
    display: string
    src: string
    range?: string
}

function fontFace({ family, weight, style, display, src, range }: FontFaceParams): string {
    return `@font-face {
    font-family: '${family}';
    ${weight ? `font-weight: ${weight};` : ''}
    ${style ? `font-style: ${style};` : ''}
    font-display: ${display};
    src: ${src};
    ${range ? `unicode-range: ${range};` : ''}
}`.trim()
}

export function generateFontFace(font: FontDescriptor): string {
    const src = Array.isArray(font.src)
        ? font.src.map(s => `url('${s}')`).join(', ')
        : `url('${font.src}')`
    return fontFace({
        family: font.family,
        weight: font.weight,
        style: font.style,
        display: font.display || 'swap',
        src,
        range: font.unicodeRange
    })
}

export function preloadFont(href: string, type = 'font/woff2'): string {
    return `<link rel="preload" href="${href}" as="font" type="${type}" crossorigin>`
}

export function googleFont(family: string, weights: number[] = [400]): string {
    const url = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@${weights.join(';')}&display=swap`
    return `<link rel="stylesheet" href="${url}">`
}

export function optimizeFont(font: FontDescriptor, opts: SubsetOptions = {}): string {
    const formats = opts.formats || ['woff2', 'woff']
    const src = formats
        .map(fmt => `url('${font.src}.${fmt}') format('font/${fmt}')`)
        .join(',\n         ')
    return fontFace({
        family: font.family,
        weight: font.weight,
        style: font.style,
        display: font.display || 'swap',
        src,
        range: opts.unicodeRange || font.unicodeRange
    })
}

export function criticalFontCSS(fonts: FontDescriptor[]): string {
    return fonts.map(generateFontFace).join('\n\n')
}
