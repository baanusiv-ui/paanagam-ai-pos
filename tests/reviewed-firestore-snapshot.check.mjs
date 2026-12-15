import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSnapshot,importReviewedSnapshot} from '../src/security/reviewed-firestore-snapshot.mjs';
const name='projects/cryptic-form-279508/databases/ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3/documents/sample/a';
const readTime='2026-12-15T00:00:00.123456789Z';
const base=()=>({sourceProject:'cryptic-form-279508',sourceDatabase:'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3',snapshotId:'00000000-0000-4000-8000-000000000003',readTime,reviewReference:'synthetic-test-only',expectedCount:1,documents:[{name,updateTime:readTime,fields:{amount:{integerValue:'9007199254740993'},at:{timestampValue:readTime}}}]});
test('preserves typed high precision source values and stable hash',()=>{
 const b=base();const r=validateSnapshot(b);
 assert.match(r.manifest,/^[0-9a-f]{64}$/);
 assert.match(r.documents[0].json,/9007199254740993/);
 assert.match(r.documents[0].json,/123456789Z/);
 b.documents[0].fields={at:b.documents[0].fields.at,amount:b.documents[0].fields.amount};
 assert.equal(validateSnapshot(b).manifest,r.manifest);
});
test('rejects cross-project documents and duplicates',()=>{
 const b=base();b.documents[0].name='projects/other/databases/default/documents/sample/a';assert.throws(()=>validateSnapshot(b));
 const d=base();d.documents.push(d.documents[0]);d.expectedCount=2;assert.throws(()=>validateSnapshot(d));
});
test('rejects bad manifest before writes',async()=>{
 const b=base();b.manifestSha256='wrong';let writes=0;
 await assert.rejects(importReviewedSnapshot({query:async()=>{writes++}},b));assert.equal(writes,0);
});
test('transaction rolls back on count mismatch',async()=>{
 const b=base();b.manifestSha256=validateSnapshot(b).manifest;const calls=[];
 await assert.rejects(importReviewedSnapshot({query:async(q)=>{calls.push(q);return {rows:[{count:'0'}]}}},b));
 assert.equal(calls[0],'BEGIN');assert.equal(calls.at(-1),'ROLLBACK');assert.ok(!calls.includes('COMMIT'));
});
test('transaction commits exact reviewed snapshot',async()=>{
 const b=base();b.manifestSha256=validateSnapshot(b).manifest;const calls=[];
 const r=await importReviewedSnapshot({query:async(q,args)=>{calls.push([q,args]);return {rows:[{count:'1'}]}}},b);
 assert.equal(r.count,1);assert.equal(calls.at(-1)[0],'COMMIT');
 assert.match(calls[1][0],/^insert into pos\.migration_snapshots/);
 assert.match(calls[2][1][3],/9007199254740993/);
});
