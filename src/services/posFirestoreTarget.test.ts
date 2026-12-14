import {describe,it,expect} from 'vitest';
import {assertPosFirestoreTarget,POS_FIREBASE_PROJECT,POS_FIRESTORE_DATABASE} from './posFirestoreTarget';

describe('POS Firebase runtime target',()=>{
 it('allows only the approved named live database',()=>{
  expect(()=>assertPosFirestoreTarget({NODE_ENV:'production'},POS_FIREBASE_PROJECT,POS_FIRESTORE_DATABASE)).not.toThrow();
  for(const [project,database] of [[POS_FIREBASE_PROJECT,'(default)'],['gen-lang-client-0958063085',POS_FIRESTORE_DATABASE], [POS_FIREBASE_PROJECT,'other']]){
   expect(()=>assertPosFirestoreTarget({NODE_ENV:'production'},project,database)).toThrow();
  }
 });
 it('permits only local demo emulator configuration',()=>{
  const env={FIRESTORE_EMULATOR_HOST:'127.0.0.1:8080'};
  expect(()=>assertPosFirestoreTarget(env,'demo-paanagam-pos','(default)')).not.toThrow();
  expect(()=>assertPosFirestoreTarget(env,POS_FIREBASE_PROJECT,'(default)')).toThrow();
  expect(()=>assertPosFirestoreTarget(env,'demo-paanagam-pos',POS_FIRESTORE_DATABASE)).toThrow();
  for(const host of ['','firestore.example.com:8080','https://localhost:8080']){
   expect(()=>assertPosFirestoreTarget({FIRESTORE_EMULATOR_HOST:host},'demo-paanagam-pos','(default)')).toThrow();
  }
  expect(()=>assertPosFirestoreTarget({...env,NODE_ENV:'production'},'demo-paanagam-pos','(default)')).toThrow();
 });
});
