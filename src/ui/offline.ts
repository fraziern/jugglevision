/**
 * Registers the service worker (SPEC 5.7) so the app opens offline after the first visit. The
 * worker file is written by the build (`tools/pwaPlugin.ts`); the dev server has none, so this
 * does nothing there. `onReady` is called once, when a first install has cached everything.
 */
export function registerOfflineSupport(onReady: () => void): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // After the page has loaded, so caching 40 MB does not compete with loading the model.
  window.addEventListener(
    'load',
    () => {
      navigator.serviceWorker
        .register(`${import.meta.env.BASE_URL}sw.js`)
        .then((registration) => {
          // Already installed (even if this load bypassed it): a new version is an update, not news.
          const firstInstall = registration.active === null;
          registration.addEventListener('updatefound', () => {
            const worker = registration.installing;
            worker?.addEventListener('statechange', () => {
              if (worker.state === 'installed' && firstInstall) onReady();
            });
          });
        })
        .catch(() => {
          // No service worker (blocked, private mode, no HTTPS): the app just needs the network.
        });
    },
    { once: true },
  );
}
