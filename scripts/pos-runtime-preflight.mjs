// Run only from an authorized Google Cloud CLI environment. No mutations.
import { spawnSync } from 'node:child_process';
const project='cryptic-form-279508', region='asia-southeast1', service='paanagampos';
const args=process.argv.slice(2);
const [live,candidate,mode]=args;
const dedicatedIdentity='paanagam-pos-runtime@cryptic-form-279508.iam.gserviceaccount.com';
const dedicatedMode=mode==='--dedicated-runtime';
if((args.length!==2 && (args.length!==3 || !dedicatedMode)) || live===candidate || [live,candidate].some(s=>typeof s!=='string'||!/^paanagampos-[a-z0-9-]{1,49}$/.test(s))) {
  console.error('Usage: node scripts/pos-runtime-preflight.mjs <expected-live-revision> <expected-zero-traffic-candidate> [--dedicated-runtime]');
  process.exit(2);
}
function describe(kind,name,fields){
  const result=spawnSync('gcloud',['run',kind,'describe',name,'--project='+project,'--region='+region,'--format=json('+fields.join(',')+')'],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
  if(result.status!==0 || result.error) throw Error('Authorized Cloud Run '+kind+' describe unavailable.');
  return JSON.parse(result.stdout);
}
try {
  const serviceState=describe('services',service,['metadata.name','metadata.generation','status.observedGeneration','status.url','status.traffic','status.conditions']);
  const traffic=(serviceState.status?.traffic??[]).map(t=>({revision:t.revisionName??null,percent:t.percent??0}));
  const ready=x=>x.status?.conditions?.some(c=>c.type==='Ready'&&c.status==='True')===true;
  const revisions=[live,candidate].map(name=>{
    const r=describe('revisions',name,['metadata.name','metadata.labels','spec.serviceAccountName','status.conditions','status.imageDigest']);
    return {name,identityMatches:r.metadata?.name===name&&r.metadata?.labels?.['serving.knative.dev/service']===service,ready:ready(r),runtimeIdentity:r.spec?.serviceAccountName??null,imageDigest:r.status?.imageDigest??null};
  });
  const checks={
    serviceMatches:serviceState.metadata?.name===service,
    serviceReady:ready(serviceState),
    generationObserved:serviceState.metadata?.generation!=null&&String(serviceState.metadata.generation)===String(serviceState.status?.observedGeneration),
    liveTraffic100:traffic.reduce((n,t)=>n+(t.revision===live?t.percent:0),0)===100,
    onlyLiveReceivesTraffic:traffic.length>0&&traffic.every(t=>Number.isInteger(t.percent)&&t.percent>=0&&t.percent<=100&&(t.percent===0||t.revision===live))&&traffic.reduce((n,t)=>n+t.percent,0)===100,
    candidateTrafficZero:traffic.filter(t=>t.revision===candidate).every(t=>t.percent===0),
    revisionsReady:revisions.every(r=>r.identityMatches&&r.ready&&r.runtimeIdentity&&r.imageDigest),
    expectedRuntimeIdentity:dedicatedMode ? revisions[1].runtimeIdentity===dedicatedIdentity : !!revisions[0].runtimeIdentity&&revisions[0].runtimeIdentity===revisions[1].runtimeIdentity,
  };
  const passed=Object.values(checks).every(Boolean);
  console.log(JSON.stringify({project,region,service,checkedAt:new Date().toISOString(),traffic,revisions,checks,identityMode:dedicatedMode?'dedicated_candidate':'unchanged_identity',dedicatedCandidateVerified:revisions[1].runtimeIdentity===dedicatedIdentity,metadataPreflightPassed:passed,adcVerified:false,productionClearance:false},null,2));
  if(!passed)process.exitCode=1;
} catch(e) {
  // Do not relay raw CLI output, which may include sensitive configuration.
  console.error('Read-only runtime preflight could not complete. Verify authorized CLI access and revision names.');
  process.exitCode=1;
}
