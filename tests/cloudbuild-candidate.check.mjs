import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const yaml = readFileSync(new URL('../cloudbuild.yaml', import.meta.url), 'utf8');
const marker = '      - |\n';
assert.equal(yaml.split(marker).length, 2, 'Expected exactly one deployment shell block');
const shell = yaml.split(marker)[1].split('\n').filter((line, i, all) => i < all.findIndex(x=>x==='images:')).map(line=>line.replace(/^        /,'')).join('\n').replaceAll('$$','$');
assert.ok(shell.startsWith('set -euo pipefail'));
const defaults = {
  DEPLOY_CANDIDATE:'false', DEDICATED_RUNTIME:'false', TARGET_SERVICE:'paanagampos',
  TARGET_REGION:'asia-southeast1', TARGET_PROJECT:'cryptic-form-279508',
  TARGET_IMAGE:'fixture-image:fixture-tag', DESCRIBE_STATUS:'0',
};
function simulate(overrides={}) {
  const dir = mkdtempSync(join(tmpdir(),'pos-build-check-'));
  try {
    const binary=join(dir,'gcloud'), log=join(dir,'calls');
    writeFileSync(log,'');
    writeFileSync(binary, '#!/bin/bash\nprintf "%s\\n" "$*" >> "$CALL_LOG"\ncase "$1 $2 $3" in\n "run services describe") exit "$DESCRIBE_STATUS";;\n "run deploy paanagampos") exit 0;;\n *) exit 97;;\nesac\n');
    chmodSync(binary,0o700);
    const result=spawnSync('/bin/bash',['-c',shell],{
      encoding:'utf8',timeout:5000,
      env:{PATH:dir, CALL_LOG:log, ...defaults,...overrides},
    });
    if(result.error)throw result.error;
    return {status:result.status,calls:readFileSync(log,'utf8').trim().split('\n').filter(Boolean)};
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
test('default build has no deployment opt-in and never invokes gcloud',()=>{
  assert.match(yaml,/^  _DEPLOY_CANDIDATE: "false"$/m);
  assert.match(yaml,/^  _TARGET_SERVICE: ""$/m);
  assert.deepEqual(simulate(),{status:0,calls:[]});
});
test('invalid flag or incorrect project, service or region fails before gcloud',()=>{
  for(const overrides of [
    {DEPLOY_CANDIDATE:'yes'},
    {DEPLOY_CANDIDATE:'true',TARGET_SERVICE:'paanagam-pos'},
    {DEPLOY_CANDIDATE:'true',TARGET_PROJECT:'other-project'},
    {DEPLOY_CANDIDATE:'true',TARGET_REGION:'other-region'},
  ]){
    const result=simulate(overrides);
    assert.notEqual(result.status,0);
    assert.deepEqual(result.calls,[]);
  }
});
test('missing existing service prevents deployment',()=>{
  const result=simulate({DEPLOY_CANDIDATE:'true',DESCRIBE_STATUS:'1'});
  assert.notEqual(result.status,0);
  assert.equal(result.calls.length,1);
  assert.match(result.calls[0],/^run services describe paanagampos /);
});
test('explicit candidate invokes only describe and zero-traffic image deployment',()=>{
  const result=simulate({DEPLOY_CANDIDATE:'true'});
  assert.equal(result.status,0);
  assert.equal(result.calls.length,2);
  assert.match(result.calls[0],/^run services describe paanagampos /);
  assert.equal(result.calls[1],'run deploy paanagampos --image=fixture-image:fixture-tag --project=cryptic-form-279508 --region=asia-southeast1 --platform=managed --no-traffic --quiet');
});

test('dedicated candidate is explicit and keeps live traffic unchanged',()=>{
  assert.match(yaml,/^  _DEDICATED_RUNTIME: "false"$/m);
  const r=simulate({DEPLOY_CANDIDATE:'true',DEDICATED_RUNTIME:'true'});
  assert.equal(r.status,0);
  assert.equal(r.calls.length,2);
  assert.equal(r.calls[1],'run deploy paanagampos --image=fixture-image:fixture-tag --project=cryptic-form-279508 --region=asia-southeast1 --platform=managed --no-traffic --service-account=paanagam-pos-runtime@cryptic-form-279508.iam.gserviceaccount.com --quiet');
  const invalid=simulate({DEPLOY_CANDIDATE:'true',DEDICATED_RUNTIME:'yes'});
  assert.notEqual(invalid.status,0);assert.deepEqual(invalid.calls,[]);
  assert.deepEqual(simulate({DEDICATED_RUNTIME:'true'}),{status:0,calls:[]});
});

test('legacy substitutions are referenced without applying runtime settings',()=>{
 for(const name of ['_PAANAGAM_INTELLIGENCE_URL','_PRODUCTION_APP_URL'])assert.ok(yaml.includes('${'+name+'}'));
 assert.doesNotMatch(shell,/LEGACY_INTELLIGENCE_URL|LEGACY_PRODUCTION_URL/);
});

test('default image uses the existing Singapore Docker repository consistently',()=>{
  assert.match(yaml,/^  _REGION: asia-southeast1$/m);
  assert.match(yaml,/^  _REPOSITORY: cloud-run-source-deploy$/m);
  assert.match(yaml,/^  _SERVICE_NAME: paanagam-pos$/m);
  const path='${_REGION}-docker.pkg.dev/$PROJECT_ID/${_REPOSITORY}/${_SERVICE_NAME}:$BUILD_ID';
  assert.equal(yaml.split(path).length-1,4,'build, push, candidate and image publication must use the same path');
});
