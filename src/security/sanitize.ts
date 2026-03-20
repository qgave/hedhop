export const escapeHtml = (unsafe: string): string => {
    return unsafe
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export const sanitizeUrl = (url: string): string => {
    // browsers strip ASCII whitespace/control chars while parsing URL schemes, so check `java\tscript:` after removing them
    const schemeCandidate = url.replace(/[\u0000-\u001F\u007F\s]+/g, '').toLowerCase();
    const dangerousProtocols = ['javascript:', 'data:', 'vbscript:'];

    return dangerousProtocols.some(p => schemeCandidate.startsWith(p))
        ? 'about:blank'
        : url;
}

export const sanitizeFilename = (filename: string): string => {
    return filename
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '.')
        .substring(0, 255);
}
