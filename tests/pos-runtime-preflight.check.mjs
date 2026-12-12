import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script=fileURLToPath(new URL('../scripts/pos-runtime-preflight.mjs',import.meta.url));
const live='paanagampos-live-fixture', candidate='paanagampos-candidate-fixture';
const ready=[{type:'Ready',status:'True'}];
function simulate(options={}) {
  const dir=mkdtempSync(join(tmpdir(),'pos-runtime-check-'));
  try {
    const binary=join(dir,'gcloud'), log=join(dir,'calls'), fixture=join(dir,'fixture.json');
    const service={metadata:{name:'paanagampos',generation:3},status:{observedGeneration:3,conditions:ready,traffic:[{revisionName:live,percent:100},{revisionName:candidate,percent:0}]}};
    if(options.traffic)service.status.traffic=options.traffic;
    if(options.stale)service.status.observedGeneration=2;
    const revision=name=>({metadata:{name,labels:{'serving.knative.dev/service':'paanagampos'}},spec:{serviceAccountName:'fixture-runtime@example.invalid'},status:{conditions:ready,imageDigest:'fixture-digest'}});
    const a=revision(live),b=revision(candidate);
    if(options.unready)b.status.conditions=[{type:'Ready',status:'False'}];
    if(options.differentIdentity)b.spec.serviceAccountName='other@example.invalid';
    if(options.dedicatedIdentity)b.spec.serviceAccountName='paanagam-pos-runtime@cryptic-form-279508.iam.gserviceaccount.com';
    if(options.foreign)b.metadata.labels['serving.knative.dev/service']='other';
    if(options.noDigest)delete b.status.imageDigest;
    writeFileSync(fixture,JSON.stringify({service,a,b,deny:!!options.deny}));
    writeFileSync(log,'');
    const stub=[
      '#!'+process.execPath,
      "const fs=require('node:fs');",
      "const args=process.argv.slice(2);fs.appendFileSync(process.env.CALL_LOG,JSON.stringify(args)+'\\n');",
      "const f=JSON.parse(fs.readFileSync(process.env.FIXTURE,'utf8'));",
      "if(f.deny){console.error('synthetic-private-output');process.exit(1);}",
      "if(args[0]!=='run'||args[2]!=='describe'||!args.includes('--project=cryptic-form-279508')||!args.includes('--region=asia-southeast1'))process.exit(97);",
      "const data=args[1]==='services'&&args[3]==='paanagampos'?f.service:args[1]==='revisions'&&args[3]===f.a.metadata.name?f.a:args[1]==='revisions'&&args[3]===f.b.metadata.name?f.b:null;",
      "if(!data)process.exit(98);console.log(JSON.stringify(data));",
    ].join('\n');
    writeFileSync(binary,stub);chmodSync(binary,0o700);
    const r=spawnSync(process.execPath,[script,...(options.args??[live,candidate])],{encoding:'utf8',timeout:10000,env:{PATH:dir,CALL_LOG:log,FIXTURE:fixture}});
    if(r.error)throw r.error;
    return {status:r.status,stdout:r.stdout,stderr:r.stderr,calls:readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
test('runtime metadata check passes only for ready isolated candidate with unchanged traffic',()=>{
  const r=simulate();
  assert.equal(r.status,0);
  const report=JSON.parse(r.stdout);
  assert.equal(report.metadataPreflightPassed,true);
  assert.equal(report.productionClearance,false);
  assert.equal(r.calls.length,3);
  assert.ok(r.calls.every(c=>c[2]==='describe'));
});
test('traffic drift, missing traffic and stale service generation fail closed',()=>{
  for(const options of [
    {traffic:[{revisionName:live,percent:99},{revisionName:candidate,percent:1}]},
    {traffic:[{revisionName:live,percent:100},{revisionName:'foreign',percent:1}]},
    {traffic:[]},{stale:true},
  ]){
    const r=simulate(options);assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).metadataPreflightPassed,false);
  }
});
test('unready revision, identity mismatch, foreign revision or missing digest fail closed',()=>{
  for(const options of [{unready:true},{differentIdentity:true},{foreign:true},{noDigest:true}]){
    const r=simulate(options);assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).productionClearance,false);
  }
});
test('invalid revision arguments never invoke gcloud; denied access is sanitized',()=>{
  const invalid=simulate({args:[live,live]});
  assert.equal(invalid.status,2);assert.deepEqual(invalid.calls,[]);
  const denied=simulate({deny:true});assert.equal(denied.status,1);
  assert.equal(denied.stdout,'');assert.ok(!denied.stderr.includes('synthetic-private-output'));
});

test('dedicated runtime migration requires the exact candidate identity, not merely a different account',()=>{
  const args=[live,candidate,'--dedicated-runtime'];
  const ok=simulate({args,dedicatedIdentity:true});
  assert.equal(ok.status,0);
  const report=JSON.parse(ok.stdout);
  assert.equal(report.identityMode,'dedicated_candidate');
  assert.equal(report.dedicatedCandidateVerified,true);
  assert.equal(report.adcVerified,false);
  assert.equal(report.productionClearance,false);
  for(const options of [{args},{args,differentIdentity:true}]){
    const r=simulate(options);assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).metadataPreflightPassed,false);
  }
  const noOptIn=simulate({dedicatedIdentity:true});
  assert.equal(noOptIn.status,1);
  const unknown=simulate({args:[live,candidate,'--unknown']});
  assert.equal(unknown.status,2);assert.deepEqual(unknown.calls,[]);
});
