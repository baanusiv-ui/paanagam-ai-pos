import {createHmac,generateKeyPairSync,sign} from 'node:crypto';
import {afterEach,expect,it,vi} from 'vitest';
import {zeroOpening,registerGst,ownerMfaZeroOpening,ownerMfaFreshOpening,assertFreshOpeningEvidence,assertCommercialOpening,commercialOpeningAt,operationalOpeningAt} from './zeroOpening';
import {assertInventoryBaseline} from './posInventoryBaseline';
const make=()=>generateKeyPairSync('ed25519');
const owner=make(),reviewer=make();
const pem=(pair:typeof owner)=>pair.publicKey.export({format:'pem',type:'spki'}).toString();
const trust={ownerId:'owner',reviewerId:'review',ownerKey:pem(owner),reviewerKey:pem(reviewer)};
const evidence={reviewReference:'scope',validThrough:'2026-12-31',cutoff:'2026-12-01T00:00:00.000Z'};
const day='2026-12-20';
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});
it('requires two distinct signatures to establish zero and current unregistered GST',()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date(day));
 vi.stubEnv('POS_OPENING_TRUST_JSON',JSON.stringify(trust));
 const {payload}=zeroOpening('owner',[],evidence,day);
 const signature=(pair:typeof owner)=>sign(null,Buffer.from(payload),pair.privateKey).toString('base64');
 const approvals={ownerSignature:signature(owner),reviewerSignature:signature(reviewer)};
 const {manifest}=zeroOpening('owner',[],evidence,day,approvals);
 expect(assertInventoryBaseline(manifest as any,'branch_valayapatty',[],[])).toMatchObject({valuePaise:0,lotCount:0});
 expect(JSON.parse(payload).financialBalancePaise).toBe(0);
 expect(registerGst(undefined,manifest,day)).toMatchObject({registration:'UNREGISTERED',mode:'DORMANT'});
 expect(()=>registerGst(undefined,manifest,'2027-01-01')).toThrow();
 expect(()=>registerGst({mode:'DORMANT'},manifest,day)).toThrow();
 expect(()=>zeroOpening('wrong',[],evidence,day,approvals)).toThrow();
 expect(()=>zeroOpening('owner',[],{...evidence,reviewReference:'altered'},day,approvals)).toThrow();
 expect(()=>zeroOpening('owner',[],evidence,day,{...approvals,reviewerSignature:approvals.ownerSignature})).toThrow();
 vi.stubEnv('POS_OPENING_TRUST_JSON',JSON.stringify({...trust,reviewerKey:pem(owner)}));
 expect(()=>zeroOpening('owner',[],evidence,day,approvals)).toThrow();
});

it('allows only scoped AAL2 owner approval and preserves tamper-evident zero opening',()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date(day));
 vi.stubEnv('POS_OWNER_BROKER_KEY_HEX',Buffer.alloc(32,7).toString('hex'));
 const access={ok:true,role:'OWNER',aal:'aal2',organizationId:'paanagam',outletId:'branch_valayapatty',userId:'owner'};
 const preview=ownerMfaZeroOpening(access,[],evidence,day);
 expect(preview.manifest).toBeUndefined();
 const {payload,manifest}=ownerMfaZeroOpening(access,[],evidence,day,preview.payload);
 expect(manifest).toMatchObject({approvalMode:'OWNER_MFA',preparedBy:'owner',verifiedBy:'system:pos-opening-reconciliation',lotCount:0,valuePaise:0});
 expect(assertInventoryBaseline(manifest as any,'branch_valayapatty',[],[])).toMatchObject({valuePaise:0,lotCount:0});
 expect(JSON.parse(payload)).toMatchObject({purpose:'pos-zero-opening-mfa-v1',financialBalancePaise:0});
 expect(registerGst(undefined,manifest,day)).toMatchObject({registration:'UNREGISTERED',mode:'DORMANT'});
 for(const bad of [{ok:false},{role:'CASHIER'},{aal:'aal1'},{outletId:'other'},{organizationId:'other'}])
  expect(()=>ownerMfaZeroOpening({...access,...bad},[],evidence,day,payload)).toThrow();
 expect(()=>ownerMfaZeroOpening(access,[],{...evidence,reviewReference:'changed'},day,payload)).toThrow();
 expect(()=>ownerMfaZeroOpening(access,[],{...evidence,cutoff:'2027-01-01T00:00:00.000Z'},day)).toThrow();
 expect(()=>registerGst(undefined,{...manifest,preparedBy:'other'},day)).toThrow();
 expect(()=>registerGst(undefined,{...manifest,opening:{...manifest!.opening,payload:payload+' '}},day)).toThrow();
 expect(()=>registerGst(undefined,manifest,'2027-01-01')).toThrow();
 expect(()=>registerGst({mode:'DORMANT'},manifest,day)).toThrow();
 vi.stubEnv('POS_OWNER_BROKER_KEY_HEX','');
 expect(()=>ownerMfaZeroOpening(access,[],evidence,day,payload)).toThrow();
});


it('separates factual opening preparation from commercial trading time',()=>{
 const opening=Date.parse(operationalOpeningAt);
 expect(operationalOpeningAt).toBe(commercialOpeningAt);
 expect(commercialOpeningAt).toBe('2026-12-21T23:30:00.000Z');
 for(const op of ['open','hold','checkout']){
  expect(()=>assertCommercialOpening(op,opening-1)).toThrow('Commercial opening not reached');
  expect(()=>assertCommercialOpening(op,NaN)).toThrow();
  expect(()=>assertCommercialOpening(op,opening)).not.toThrow();
 }
 for(const op of ['previewZero','approveZero','catalogue','receive','state','reconcile','close'])expect(()=>assertCommercialOpening(op,opening-1)).not.toThrow();
});

it('fresh outlet needs no migration cutoff, uses actual GST evidence and rejects missing or changed legacy exclusion',()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-16T00:00:00.000Z'));
 vi.stubEnv('POS_OWNER_BROKER_KEY_HEX',Buffer.alloc(32,7).toString('hex'));
 const access={ok:true,role:'OWNER',aal:'aal2',organizationId:'paanagam',outletId:'branch_valayapatty',userId:'owner'};
 const scope={opening_mode:'FRESH_START',opening_state:'pending',historical_import_required:false,owner_approval_reference:'synthetic-fresh-scope'};
 const exclusion={organizationId:'paanagam',outletId:'branch_valayapatty',state:'VERIFIED_BLOCKED',method:'VERIFIED_LEGACY_WRITE_GUARD',reference:'synthetic-test-only',verifiedAt:'2026-12-15T00:00:00.000Z'};
 const gst={mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'actual-test-gst',validThrough:'2026-12-31',revision:'test'};
 const date='2026-12-16';
 const preview=ownerMfaFreshOpening(access,[],scope,exclusion,gst,date,true);
 const statement=JSON.parse(preview.payload);
 expect(statement).toMatchObject({openingMode:'FRESH_START',commercialOpeningAt,financialBalancePaise:0,inventoryPaise:0,gst});
 expect(statement).not.toHaveProperty('cutoff');
 expect(preview.manifest).toBeUndefined();
 const {manifest}=ownerMfaFreshOpening(access,[],scope,exclusion,gst,date,true,preview.payload);
 expect(assertInventoryBaseline(manifest as any,'branch_valayapatty',[],[])).toMatchObject({lotCount:0,valuePaise:0});
 expect(registerGst(undefined,manifest,date)).toEqual(gst);
 expect(registerGst(gst,manifest,date)).toEqual(gst);
 expect(()=>registerGst(gst,{...manifest,opening:undefined},date)).toThrow();
 expect(()=>registerGst(gst,{...manifest,opening:{...manifest!.opening,mac:'0'.repeat(64)}},date)).toThrow();
 const payload=preview.payload.replace(commercialOpeningAt,'2026-12-19T23:30:00.000Z');
 const mac=createHmac('sha256',Buffer.alloc(32,7)).update('paanagam-pos-opening-proof-v1:').update(payload).digest('hex');
 const historical={...manifest,opening:{...manifest!.opening,payload,mac}};
 expect(registerGst(gst,historical,'2026-12-22')).toEqual(gst);
 expect(()=>assertCommercialOpening('checkout',Date.parse('2026-12-21T23:29:59.999Z'))).toThrow();
 const renewed={...gst,revision:'renewed',validThrough:'2027-12-31'};
 expect(registerGst(renewed,manifest,'2027-01-01')).toEqual(renewed);
 for(const bad of [{opening_mode:'MIGRATION'},{opening_state:'active'},{historical_import_required:true}])
  expect(()=>assertFreshOpeningEvidence({...scope,...bad},exclusion,gst,date)).toThrow();
 for(const bad of [undefined,{...exclusion,state:'UNVERIFIED'},{...exclusion,outletId:'other'},{...exclusion,verifiedAt:'2026-12-20T00:00:00.000Z'}])
  expect(()=>assertFreshOpeningEvidence(scope,bad,gst,date)).toThrow();
 expect(()=>assertFreshOpeningEvidence(scope,exclusion,{...gst,validThrough:'2026-12-19'},date)).toThrow();
 expect(()=>ownerMfaFreshOpening(access,[],scope,exclusion,gst,date,false)).toThrow();
 expect(()=>ownerMfaFreshOpening({...access,aal:'aal1'},[],scope,exclusion,gst,date,true)).toThrow();
 expect(()=>ownerMfaFreshOpening(access,[],scope,{...exclusion,reference:'changed'},gst,date,true,preview.payload)).toThrow();
 expect(()=>ownerMfaFreshOpening(access,[],scope,exclusion,{...gst,revision:'changed'},date,true,preview.payload)).toThrow();
 expect(()=>registerGst(undefined,{...manifest,opening:{...manifest!.opening,payload:preview.payload+' '}},date)).toThrow();
});
