import {describe,it,expect} from 'vitest';
import {sharedRehearsalEnabled,assertRehearsalSession} from '../services/sharedRehearsalGate';
describe('Shared checkout HTTP rehearsal isolation',()=>{
 it('requires explicit flag and emulator and denies production regardless of flag',()=>{
  const env={NODE_ENV:'development',FIRESTORE_EMULATOR_HOST:'localhost:8080',POS_SHARED_REHEARSAL_ENABLED:'true'};
  expect(sharedRehearsalEnabled(env)).toBe(true);
  expect(sharedRehearsalEnabled({...env,NODE_ENV:'production'})).toBe(false);
  expect(sharedRehearsalEnabled({...env,FIRESTORE_EMULATOR_HOST:undefined})).toBe(false);
  expect(sharedRehearsalEnabled({...env,POS_SHARED_REHEARSAL_ENABLED:undefined})).toBe(false);
 });
 it('requires explicit human scope and matching outlet',()=>{
  const c={kind:'SCOPED_SESSION',scopes:['pos:human'],sub:'u',branchId:'b',role:'CASHIER'};
  expect(assertRehearsalSession(c,'b')).toBe(c);
  expect(()=>assertRehearsalSession({...c,scopes:['*']},'b')).toThrow();
  expect(()=>assertRehearsalSession(c,'other')).toThrow();
  expect(()=>assertRehearsalSession({...c,kind:'SERVICE_TOKEN'},'b')).toThrow();
 });
});
