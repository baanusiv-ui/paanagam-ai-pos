// Operator-only command for a separately approved, isolated Cloud Run Job.
// No HTTP endpoint, mutations, Auth configuration queries or credential output.
import {applicationDefault, initializeApp, deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
const project='cryptic-form-279508';
const database='ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3';
const identity='paanagam-pos-runtime@cryptic-form-279508.iam.gserviceaccount.com';
const metadataBase='http://metadata.google.internal/computeMetadata/v1/';
async function metadata(path){
  const r=await fetch(metadataBase+path,{headers:{'Metadata-Flavor':'Google'},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!r.ok||r.headers.get('Metadata-Flavor')!=='Google')throw Error('metadata unavailable');
  return (await r.text()).trim();
}
let app;
try {
  if(!process.env.CLOUD_RUN_JOB||process.env.K_SERVICE||process.env.FIRESTORE_EMULATOR_HOST||process.env.GOOGLE_APPLICATION_CREDENTIALS||process.env.GOOGLE_GHA_CREDS_PATH||process.env.CLOUDSDK_CONFIG||existsSync(join(homedir(),'.config','gcloud','application_default_credentials.json')))throw Error('isolated keyless job required');
  if((process.env.FIREBASE_PROJECT_ID&&process.env.FIREBASE_PROJECT_ID!==project)||(process.env.FIRESTORE_DATABASE_ID&&process.env.FIRESTORE_DATABASE_ID!==database))throw Error('unexpected target');
  const [actualProject,actualIdentity]=await Promise.all([metadata('project/project-id'),metadata('instance/service-accounts/default/email')]);
  if(actualProject!==project||actualIdentity!==identity)throw Error('unexpected runtime identity');
  app=initializeApp({projectId:project,credential:applicationDefault()},'pos-adc-probe');
  const db=getFirestore(app,database);
  const snapshot=await db.collection('products').limit(1).get();
  // Even successful reads only establish this sampled read, never write access,
  // deployed rule enforcement, complete data coverage or least-privilege IAM.
  console.log(JSON.stringify({project,database,runtimeIdentityVerified:true,namedDatabaseReadVerified:true,sampleNonempty:!snapshot.empty,writeAccessVerified:false,leastPrivilegeVerified:false,productionClearance:false,checkedAt:new Date().toISOString()}));
  if(snapshot.empty)process.exitCode=1;
}catch{
  console.error('ADC preflight incomplete. Check the isolated job identity, approved named database and read permission. No raw diagnostic output emitted.');
  process.exitCode=1;
}finally{if(app)await deleteApp(app).catch(()=>{});}
