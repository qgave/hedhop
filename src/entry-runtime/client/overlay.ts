type OverlayDocument = Pick<Document, 'getElementById' | 'body'>;

export const renderHydrationOverlay = (error: unknown, doc: OverlayDocument = document): void => {
    const escape = (s: string) => s.replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c] || c));

    const msg = error instanceof Error ? escape(error.message) : 'Unknown error';
    const stack = error instanceof Error ? escape(error.stack || '') : '';
    const host = doc.getElementById('eidra') ?? doc.body;

    host.innerHTML = `
        <div style="padding:2rem;text-align:center;font-family:system-ui">
            <h1 style="color:#dc2626">Hydration Error</h1>
            <p>${msg}</p>
            <pre style="text-align:left;background:#f3f4f6;padding:1rem;border-radius:0.5rem;overflow:auto">${stack}</pre>
            <button onclick="location.reload()" style="padding:0.5rem 1rem;cursor:pointer;margin-top:1rem">Reload</button>
        </div>`;
};
