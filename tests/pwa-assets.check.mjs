import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pwaAssets,pwaManifests,pwaAssetsPlugin} from '../scripts/pwa-assets.mjs';
const root=new URL('../',import.meta.url);
const read=p=>readFileSync(new URL(p,root));
const dims=buf=>{assert.equal(buf.subarray(1,4).toString(),'PNG');return [buf.readUInt32BE(16),buf.readUInt32BE(20)];};
for(const name of pwaManifests){
 test(name+' is installable and every icon is a real, emitted file',()=>{
  assert.ok(pwaAssets.includes(name),'manifest is emitted by the candidate build');
  const m=JSON.parse(read('public/'+name).toString());
  for(const k of ['id','name','short_name','start_url','scope','display','background_color','theme_color'])assert.ok(m[k],k);
  assert.equal(m.display,name==='cashier-manifest.webmanifest'?'fullscreen':'standalone');
  assert.ok(m.start_url.startsWith(m.scope),'start_url inside scope');
  const find=(size,purpose)=>m.icons.find(i=>i.sizes===size&&i.purpose===purpose);
  assert.ok(find('192x192','any')&&find('512x512','any'),'192 and 512 any icons');
  assert.ok(find('512x512','maskable'),'maskable icon');
  for(const icon of m.icons){
   assert.ok(icon.src.startsWith('/')&&!icon.src.includes('..'));
   const file=icon.src.slice(1);
   assert.ok(pwaAssets.includes(file),icon.src+' is emitted');
   const [w,h]=dims(read('public/'+file));
   assert.equal(icon.sizes,w+'x'+h,icon.src+' declared size matches file');
   assert.notEqual(icon.purpose,'any maskable','purposes are declared separately');
  }
 });
}
test('service worker never caches',()=>{
 const sw=read('public/pwa-sw.js').toString();
 assert.doesNotMatch(sw,/caches\.|respondWith|importScripts/);
 assert.ok(pwaAssets.includes('pwa-sw.js'));
});
test('runtime serves the expenses entry inside its manifest scope without redirecting',()=>{
 const launch=read('supabase-runtime/launch.mjs').toString();
 assert.ok(launch.includes("app.get(['/expenses','/expenses/']"));
 assert.ok(launch.includes("sendFile(resolve('dist-supabase-candidate/expenses.html'))"));
 assert.doesNotMatch(launch,/redirect\('\/expenses/);
 assert.match(read('expenses.html').toString(),/rel="manifest" href="\/expenses-manifest\.webmanifest"/);
});
test('cashier entry links its manifest and registers the service worker',()=>{
 const html=read('supabase-candidate.html').toString();
 assert.match(html,/rel="manifest" href="\/cashier-manifest\.webmanifest"/);
 assert.match(html,/rel="apple-touch-icon"/);
 assert.match(read('src/supabase-candidate.tsx').toString(),/registerPwa\('\/supabase-candidate\.html'\)/);
 const m=JSON.parse(read('public/cashier-manifest.webmanifest').toString());
 assert.equal(m.orientation,'landscape','installed cashier must request landscape orientation');
});
test('installation work leaves the landscape 6x4 menu grid and its controls untouched',()=>{
 const css=read('src/plugins/express-cashier/express.css').toString();
 assert.match(css,/\.xc-grid\{[^}]*grid-template-columns:repeat\(6,minmax\(0,1fr\)\);grid-template-rows:repeat\(4,minmax\(0,1fr\)\)/);
 assert.doesNotMatch(css,/\.xc-rotate/);
 const cashier=read('src/plugins/express-cashier/ExpressCashier.tsx').toString();
 assert.doesNotMatch(cashier,/xc-rotate/);
 assert.ok(cashier.includes("useCashierDisplay(user.role === 'CASHIER')"));
 const display=read('src/plugins/express-cashier/useCashierDisplay.ts').toString();
 assert.ok(display.includes("orientation?.lock?.('landscape')"));
 assert.match(display,/if \(cashier\) \{\s*void lockLandscape\(\)/);
 const owner=read('src/plugins/finance/OwnerHome.tsx').toString();
 assert.doesNotMatch(owner,/position:\s*'fixed'/);
 assert.match(owner,/openExpenses=/);
 assert.match(cashier,/openExpenses=\{user\.role==='OWNER'\?openExpenses:undefined\}/);
 assert.equal(JSON.parse(read('public/expenses-manifest.webmanifest').toString()).orientation,'portrait');
});

test('legacy root worker upgrades to the same non-caching worker as the scoped PWAs',()=>{
 const assets=new Map();
 pwaAssetsPlugin().generateBundle.call({emitFile:asset=>assets.set(asset.fileName,asset.source)});
 const worker=assets.get('sw.js');
 assert.ok(worker);
 assert.deepEqual(worker,assets.get('pwa-sw.js'));
 assert.match(worker.toString(),/self\.skipWaiting\(\)/);
 assert.match(worker.toString(),/self\.clients\.claim\(\)/);
 assert.doesNotMatch(worker.toString(),/respondWith|caches\.|indexedDB|\.navigate\(|importScripts/);
});
