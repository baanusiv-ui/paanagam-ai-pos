import {createHash} from 'node:crypto';
const SOURCE_PROJECT='cryptic-form-279508';
const SOURCE_DATABASE='ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3';
const PREFIX='projects/'+SOURCE_PROJECT+'/databases/'+SOURCE_DATABASE+'/documents/';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const timestamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(v)&&Number.isFinite(Date.parse(v));
const sha=s=>createHash('sha256').update(s).digest('hex');
const canonical=v=>{
 if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
 if(typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype)return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 throw new Error('Unsupported snapshot value');
};
// The input is a reviewed Firestore REST typed-field export, not plain JS SDK objects.
// Keep integerValue as a decimal string and timestampValue at original precision.
// Review and exclude credentials and unapproved PII before providing any snapshot.
export function validateSnapshot(bundle){
 if(!bundle||bundle.sourceProject!==SOURCE_PROJECT||bundle.sourceDatabase!==SOURCE_DATABASE||
 typeof bundle.snapshotId!=='string'||!UUID.test(bundle.snapshotId)||!timestamp(bundle.readTime)||
 typeof bundle.reviewReference!=='string'||!bundle.reviewReference.trim()||
 !Array.isArray(bundle.documents)||!Number.isSafeInteger(bundle.expectedCount)||bundle.expectedCount!==bundle.documents.length)throw new Error('Invalid reviewed snapshot manifest');
 const seen=new Set();
 const documents=bundle.documents.map(d=>{
  if(typeof d.name!=='string'||!d.name.startsWith(PREFIX)||!timestamp(d.updateTime)||!d.fields||Object.getPrototypeOf(d.fields)!==Object.prototype)throw new Error('Invalid source document');
  const parts=d.name.slice(PREFIX.length).split('/');
  if(parts.length<2||parts.length%2!==0||parts.some(x=>!x)||seen.has(d.name))throw new Error('Invalid or duplicate document path');
  seen.add(d.name);
  const json=canonical(d.fields);
  return {name:d.name,updateTime:d.updateTime,json,hash:sha(canonical({name:d.name,updateTime:d.updateTime,fields:d.fields}))};
 }).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 const manifest=sha(canonical({sourceProject:SOURCE_PROJECT,sourceDatabase:SOURCE_DATABASE,readTime:bundle.readTime,documents:documents.map(d=>[d.name,d.hash])}));
 return {documents,manifest};
}
// Only call using a dedicated transaction-capable connection and owner-reviewed input.
// No overwrite, no automatic retry after an ambiguous commit, no production activation.
export async function importReviewedSnapshot(client,bundle){
 const {documents,manifest}=validateSnapshot(bundle);
 if(bundle.manifestSha256!==manifest)throw new Error('Snapshot checksum mismatch');
 await client.query('BEGIN');
 try{
  await client.query('insert into pos.migration_snapshots(snapshot_id,source_project,source_database,source_read_time,expected_count,manifest_sha256,review_reference) values ($1,$2,$3,$4,$5,$6,$7)',[bundle.snapshotId,SOURCE_PROJECT,SOURCE_DATABASE,bundle.readTime,bundle.expectedCount,manifest,bundle.reviewReference]);
  for(const d of documents)await client.query('insert into pos.migration_documents(snapshot_id,document_path,source_update_time,typed_fields,content_sha256) values ($1,$2,$3,$4::jsonb,$5)',[bundle.snapshotId,d.name,d.updateTime,d.json,d.hash]);
  const r=await client.query('select count(*)::text as count from pos.migration_documents where snapshot_id=$1',[bundle.snapshotId]);
  if(r.rows?.[0]?.count!==String(documents.length))throw new Error('Staged document count mismatch');
  await client.query('COMMIT');
 }catch(err){try{await client.query('ROLLBACK')}catch{}throw err;}
 return {count:documents.length,manifest};
}
