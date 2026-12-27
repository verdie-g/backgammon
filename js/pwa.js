/**
 * Service worker registration (PWA offline support).
 * No-op on browsers without service worker support or on file:// URLs.
 */

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {
            /* offline support unavailable; the game still works online */
        });
    });
}
