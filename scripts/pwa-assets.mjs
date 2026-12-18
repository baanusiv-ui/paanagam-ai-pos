// Static PWA files for the isolated candidate. The candidate Vite build runs with publicDir:false
// (so the whole public/ folder is never published); only this explicit allow-list is emitted.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
export const pwaAssets = Object.freeze([
  'pwa-192x192.png',
  'pwa-512x512.png',
  'pwa-maskable-512x512.png',
  'apple-touch-icon.png',
  'pwa-sw.js',
  'expenses-manifest.webmanifest',
  'cashier-manifest.webmanifest',
]);
export const pwaManifests = Object.freeze(['expenses-manifest.webmanifest','cashier-manifest.webmanifest']);
export function pwaAssetsPlugin(root = process.cwd()) {
  return {
    name: 'candidate-pwa-assets',
    generateBundle() {
      // Older installations still check /sw.js for updates. Replace the cached
      // navigation fallback without deleting storage or reloading an active till.
      this.emitFile({type: 'asset', fileName: 'sw.js', source: readFileSync(resolve(root, 'public', 'pwa-sw.js'))});
      for (const file of pwaAssets) {
        this.emitFile({type: 'asset', fileName: file, source: readFileSync(resolve(root, 'public', file))});
      }
    },
  };
}
