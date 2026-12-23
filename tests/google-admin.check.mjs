import test from 'node:test';
import assert from 'node:assert/strict';
import {adminAllowed,handleAdmin} from '../supabase-runtime/owner-admin.mjs';
import {authorizeAdmin,adminMirror} from '../supabase-runtime/admin-grant.mjs';
import {cashierCommand} from '../src/services/expressCandidate.ts';

const scope={organizationId:'paanagam',outletId:'branch_valayapatty'};
const owner={...scope,ok:true,role:'OWNER',userId:'11111111-1111-4111-8111-111111111111',aal:'aal2'};
const claims={iss:'https://dmazzhiyljwxwthkzsuv.supabase.co/auth/v1',sub:owner.userId,aal:'aal2',role:'authenticated',aud:'authenticated',is_anonymous:false,session_id:'22222222-2222-4222-8222-222222222222',exp:Math.floor(Date.now()/1000)+600};
const request={...scope,authorization:'Bearer a.b.c'};
const deps={owner:async()=>owner,verifyClaims:async()=>({data:{claims}}),query:async()=>({rows:[{allowed:true}]}),key:'aa'.repeat(32)};
const denied=['open','state','workspace','checkout','cashier','hold','close','refund','recordRefund','payment','paytm','pendingPayment','print','savePrinter','receipt','staffLogin','approveZero','importPrepared','receive','physicalStock','trialApprove','__proto__'];
test('admin requires both an actual AAL2 owner and a current binding, even for reads',async()=>{
 Object.assign(process.env,{RENDER:'true',POS_OWNER_AUTH_POLICY:'google_only',POS_EXPRESS_CANDIDATE:'1',PAANAGAM_SUPABASE_CANDIDATE:'1'});
 for(const patch of [{ok:false},{role:'CASHIER'},{role:'BRANCH_MANAGER'},{aal:'aal1'},{outletId:'other'},{organizationId:'other'}])
  assert.equal(await authorizeAdmin({...deps,owner:async()=>({...owner,...patch})},request),null);
 for(const patch of [{aal:'aal1'},{exp:1},{sub:'other'},{is_anonymous:true},{session_id:''}])
  assert.equal(await authorizeAdmin({...deps,verifyClaims:async()=>({data:{claims:{...claims,...patch}}})},request),null);
 assert.equal(await authorizeAdmin({...deps,query:async()=>({rows:[{allowed:false}]})},request),null);
 const grant=await authorizeAdmin(deps,request);
 const runtime={scope,googleHttp:{},authorizeAdmin:async()=>grant,adminStaff:async(_,input)=>({ok:true,result:input.op})};
 assert.equal((await handleAdmin({...runtime,authorizeAdmin:async()=>({...grant})},request.authorization,{op:'session'})).status,403);
 assert.ok(adminMirror(grant,{uid:owner.userId,branchId:scope.outletId,role:'CASHIER',active:false}));
 assert.ok(!adminMirror(grant,{uid:owner.userId,branchId:scope.outletId,role:'CASHIER',active:true}));
 for(const op of denied){
  assert.equal((await handleAdmin(runtime,request.authorization,{op})).status,403);
  await assert.rejects(cashierCommand({},grant,{op}),/not permitted/);
 }
 for(const op of ['list','add','cancel','deactivate','revoke'])
  assert.equal((await handleAdmin(runtime,request.authorization,{op:'staff',input:{op}})).result,op);
 for(const op of ['activate','invite','lookup','changeRole','checkout'])
  assert.equal((await handleAdmin(runtime,request.authorization,{op:'staff',input:{op}})).status,403);
});
test('explicit command allowlist excludes openings, device controls, blended imports and unknown finance actions',()=>{
 for(const op of ['session','catalogue','stock','movements','billingMenu','inventoryImport'])assert.ok(adminAllowed({op}));
 for(const op of ['list','create','audit','attachment','reverse'])assert.ok(adminAllowed({op:'finance',input:{op}}));
 for(const action of [undefined,'link','unlink'])assert.ok(adminAllowed({op:'editCatalogue',input:{id:'p',action}}));
 for(const input of [{source:'x'},{importPrepared:true},{id:'p',action:'approve'},{id:'p',role:'OWNER'}])assert.ok(!adminAllowed({op:'editCatalogue',input}));
 assert.ok(adminAllowed({op:'saveMenuDisplay',input:{}}));
 assert.ok(adminAllowed({op:'purchase',input:{op:'supplier'}}));
 for(const op of ['finance','purchase','staff'])assert.ok(!adminAllowed({op,input:{op:'payment'}}));
 assert.ok(!adminAllowed({op:'inventoryImport',input:{draft:{ingredients:[[]],purchases:[[]]}}}));
});
