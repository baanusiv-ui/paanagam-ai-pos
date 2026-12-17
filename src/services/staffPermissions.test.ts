import {it,expect} from 'vitest';
import {permitsCommand,validateShiftAmounts} from './expressCandidate';
import {staffAuthorization} from '../../supabase-runtime/staff.mjs';

it('keeps commercial, receiving, refund and owner permissions separate',()=>{
 for(const role of ['CASHIER','BRANCH_MANAGER','INVENTORY_MANAGER']){
  for(const op of ['staff','catalogue','editCatalogue','approveZero','saveMenuDisplay','fullRefund','produce','pack'])
   expect(permitsCommand(role,op)).toBe(false);
  expect(permitsCommand(role,'checkout')).toBe(role!=='INVENTORY_MANAGER');
  expect(permitsCommand(role,'open')).toBe(role!=='INVENTORY_MANAGER');
  expect(permitsCommand(role,'receive')).toBe(role!=='CASHIER');
  expect(permitsCommand(role,'recordRefund')).toBe(role==='BRANCH_MANAGER');
 }
 expect(permitsCommand('unknown','state')).toBe(false);
});
it('denies staff changes, cross-outlet access, stale sessions, owner substitution and missing MFA',async()=>{
 const req={authorization:'Bearer a.b.c',organizationId:'paanagam',outletId:'branch_valayapatty'};
 const claims={sub:crypto.randomUUID(),session_id:crypto.randomUUID(),aal:'aal2',aud:'authenticated',role:'authenticated',
  iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',exp:Math.floor(Date.now()/1000)+60};
 let role:string|null='CASHIER',queries=0;
 const auth=staffAuthorization({owner:async()=>({ok:false,status:403}),key:'ab'.repeat(32),
  verifyClaims:async()=>({data:{claims}}),query:async()=>{queries++;return {rows:[{result:{role}}]};}});
 for(const op of ['add','invite','list','activate','deactivate','revoke'])expect((await auth(req,{op})).ok).toBe(false);
 expect((await auth({...req,outletId:'ALL'},undefined)).ok).toBe(false);
 expect(queries).toBe(0);
 expect(await auth(req,undefined)).toMatchObject({ok:true,role:'CASHIER'});
 role=null;
 expect((await auth(req,undefined)).ok).toBe(false);
 role='OWNER';
 expect((await auth(req,undefined)).ok).toBe(false);
 role='CASHIER';claims.aal='aal1';
 expect((await auth(req,undefined)).ok).toBe(true);
 role='INVENTORY_MANAGER';claims.aal='aal1';
 expect((await auth(req,undefined)).ok).toBe(true);
 role='BRANCH_MANAGER';claims.aal='aal1';
 expect((await auth(req,undefined)).ok).toBe(false);
});

it('accepts exact zero and protects the signed first-shift baseline',()=>{
 expect(()=>validateShiftAmounts(true,0,0)).not.toThrow();
 for(const [cash,petty] of [[1,0],[0,1],[-1,0],[0,NaN]])expect(()=>validateShiftAmounts(true,cash,petty)).toThrow();
 expect(()=>validateShiftAmounts(false,100,200)).not.toThrow();
 expect(()=>validateShiftAmounts(false,0,0.5)).toThrow();
 for(const op of ['open','hold','retrieve','discard','checkout','reconcile','close']){
  expect(permitsCommand('CASHIER',op)).toBe(true);
  expect(permitsCommand('INVENTORY_MANAGER',op)).toBe(false);
 }
});
