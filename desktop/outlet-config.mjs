// CI-only packaging metadata. Never modify a developer's desktop package.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.platform,'win32');
assert.ok(!process.env.DESKTOP_ACCEPTANCE_ORIGIN);
const path='desktop/package.json',pkg=JSON.parse(readFileSync(path,'utf8'));
assert.equal(pkg.version,'0.2.4');
assert.equal(pkg.build.appId,'in.paanagam.pos.acceptance');
pkg.name='paanagam-pos-outlet';
pkg.description='Paanagam outlet readiness terminal';
pkg.build.appId='in.paanagam.pos.outlet';
pkg.build.productName='Paanagam POS Outlet';
pkg.build.nsis.artifactName='Paanagam-POS-Outlet-Setup-x64.exe';
pkg.build.nsis.runAfterFinish=false;
pkg.build.portable.artifactName='Paanagam-POS-Outlet-Portable-x64.exe';
writeFileSync(path,JSON.stringify(pkg,null,2));
