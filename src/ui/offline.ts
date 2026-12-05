/**
 * Registers the service worker (SPEC 5.7) so the app opens offline after the first visit. The
 * worker file is written by the build (`tools/pwaPlugin.ts`); the dev server has none, so this
 * does nothing there. `onReady` is called once, when a first install has cached everything.
 */
export function registerOfflineSupport(onReady: () => void): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // After the page has loaded, so caching 50 MB does not compete with loading the model.
  const start = (): void => {
    void setUp(onReady);
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

async function setUp(onReady: () => void): Promise<void> {
  try {
    // A worker already registered (even if this load bypassed it, as a shift-reload does) means a
    // later "ready" is an update, not news. Asked before registering, so it cannot race the install.
    const firstInstall = (await navigator.serviceWorker.getRegistration()) === undefined;
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
    // Resolves once a worker is active, which for a first install is after everything is cached.
    await navigator.serviceWorker.ready;
    if (firstInstall) onReady();
  } catch {
    // No service worker (blocked, private mode, no HTTPS): the app just needs the network.
  }
}
