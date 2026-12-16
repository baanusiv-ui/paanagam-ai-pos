export function registerPwa(scope: string): void {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/pwa-sw.js', { scope }).catch(() => undefined);
  });
}
