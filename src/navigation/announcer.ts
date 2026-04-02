'use client'

let announcer: HTMLElement | null = null;

export const announceRoute = (pathname: string): void => {
    if (typeof document === 'undefined') return;
    if (!announcer) {
        announcer = document.getElementById('hedhop-route-announcer');
        if (!announcer) {
            announcer = document.createElement('div');
            announcer.id = 'hedhop-route-announcer';
            announcer.setAttribute('aria-live', 'polite');
            announcer.setAttribute('aria-atomic', 'true');
            announcer.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;';
            document.body.appendChild(announcer);
        }
    }

    requestAnimationFrame(() => {
        if (announcer) announcer.textContent = document.title || pathname;
    });
};
