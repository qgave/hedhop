'use client'

/** @internal */
export const focusRouteTarget = (): void => {
    if (typeof document === 'undefined') return;
    const target =
        document.querySelector<HTMLElement>('main, [role="main"]') ??
        document.querySelector<HTMLElement>('h1, [role="heading"]') ??
        document.getElementById('eidra');
    if (!target) return;

    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    try {
        target.focus({ preventScroll: true });
    } catch {
        target.focus();
    }
};

export const scheduleRouteFocus = (): void => {
    if (typeof document === 'undefined') return;
    requestAnimationFrame(() => {
        focusRouteTarget();
        // if React commits the transition after the first frame, focus falls back to <body>; refocus the new landmark once it lands
        requestAnimationFrame(() => {
            const active = document.activeElement;
            if (!active || active === document.body) focusRouteTarget();
        });
    });
};
