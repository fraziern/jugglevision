/**
 * Registers the service worker (SPEC 5.7) so the app opens offline after the first visit. The
 * worker file is written by the build (`tools/pwaPlugin.ts`); the dev server has none, so this
 * does nothing there. `onReady` is called once, when a first install has cached everything.
 */
export function registerOfflineSupport(onReady: () => void): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const controlled = navigator.serviceWorker.controller !== null; // an update, not a first install
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .then((registration) => {
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && !controlled) onReady();
        });
      });
    })
    .catch(() => {
      // No service worker (blocked, private mode, no HTTPS): the app just needs the network.
    });
}
