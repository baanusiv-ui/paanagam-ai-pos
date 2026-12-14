import {afterEach,describe,it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {parsePosRehearsalSnapshot} from './__fixtures__/pbos-pos-rehearsal-contract';
import {posRehearsalFixture} from './__fixtures__/pbos-pos-rehearsal-snapshot';
import type {Firestore} from 'firebase-admin/firestore';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift} from '../types/domain';
import {planSharedCheckout,type CheckoutInput} from '../engines/sharedCheckoutEngine';
import {reconcileInventoryBaseline} from './posInventoryBaseline';
import {IntelligenceExportCandidateRepository} from './intelligenceExportCandidateRepository';

const branchId='branch_valayapatty',day='2026-12-10',now='2026-12-10T00:00:00Z';
const i:Ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
const product:Product={id:'p',sku:'p',barcode:'',name:'Tea',tamilName:'',category:'Tea',pricePaise:1000,taxRatePercent:5,taxInclusive:false,recipeId:'r',packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'BEVERAGE',modifiers:[]};
const recipe:Recipe={id:'r',productId:'p',version:1,yieldPortions:1,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'i',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
const lot:PurchaseBatch={id:'lot',branchId,ingredientId:'i',supplierId:'synthetic-supplier',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'OPENING',status:'ACTIVE'};
const actor={uid:'synthetic-staff',role:'CASHIER' as const,branchId,name:'Cashier'};
const shift:Shift={id:'sh',branchId,cashierUid:actor.uid,cashierName:'Cashier',deviceId:'dev',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:now};
const input:CheckoutInput={txId:'synthetic-sale',shiftId:'sh',orderType:'DINE_IN',lines:[{productId:'p',qty:2,modifierIds:[]}],discountPercent:10,payments:[{method:'CASH',amountPaise:1000},{method:'UPI',amountPaise:890}]};
function setup(){
  vi.stubEnv('NODE_ENV','test');vi.stubEnv('FIRESTORE_EMULATOR_HOST','127.0.0.1:8080');vi.stubEnv('POS_SHARED_REHEARSAL_ENABLED','true');
  const p=planSharedCheckout({input,actor,shift,products:[product],recipes:[recipe],ingredients:[i],batches:[lot],finishedStockPresent:false,billNumber:'PNG-1',day,now});
  const root='posInventory/'+branchId;
  const sale={...p.sale,customerPhone:'synthetic-private-phone'};
  const data:Record<string,any[]>={sales:[sale],journalEntries:p.journals,returnRefunds:[],ingredients:[i],productionBatches:[],
    [root+'/sales']:[sale],[root+'/refundRecords']:[],[root+'/journals']:p.journals,[root+'/lots']:p.batches,[root+'/finishedGoods']:[],[root+'/movements']:p.movements};
  const manifest={branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'synthetic',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[i],p.batches)};
  const ref=(path:string):any=>({path,collection:(n:string)=>ref(path+'/'+n),doc:(n:string)=>ref(path+'/'+n),where:()=>ref(path),limit:()=>ref(path)});
  const get=vi.fn(async(q:{path:string})=>{if(q.path===root)return {data:()=>manifest};const rows=data[q.path];if(!rows)throw Error('Unexpected path');return {size:rows.length,docs:rows.map(r=>({id:r.id,data:()=>r}))};});
  const runTransaction=vi.fn(async(fn:(tx:unknown)=>Promise<unknown>,_opts:unknown)=>fn({get}));
  const collection=vi.fn(ref);
  const repo=new IntelligenceExportCandidateRepository({collection,runTransaction} as unknown as Firestore);
  return {repo,data,root,collection,runTransaction,get};
}
afterEach(()=>vi.unstubAllEnvs());
describe('isolated combined POS export snapshot',()=>{
  it('uses one read-only snapshot and exposes only reconciled aggregates',async()=>{
    const s=setup();
    const result=await s.repo.rehearseExport(branchId,day);
    expect(result).toMatchObject({authoritative:false,productionExportAllowed:false,sales:{totals:{bills:1,grossCollectedPaise:1890,netRevenuePaise:1800},productDemand:[{productId:'p',grossUnitsSold:2}]},inventory:{rows:[{ingredientId:'i',unit:'ml',eligibleQuantity:80}],dailyMovements:[{kind:'ingredient',itemId:'i',unit:'ml',movementType:'POS_CONSUME',quantityDelta:-20}]}});
    expect(s.runTransaction).toHaveBeenCalledTimes(1);
    expect(s.runTransaction).toHaveBeenCalledWith(expect.any(Function),{readOnly:true});
    expect(JSON.stringify(result)).not.toMatch(/synthetic-private-phone|synthetic-staff|synthetic-supplier|synthetic-sale|PNG-1/);
  });
  it('refuses production or foreign scope before any read',async()=>{
    const s=setup();vi.stubEnv('NODE_ENV','production');
    await expect(s.repo.rehearseExport(branchId,day)).rejects.toThrow();
    vi.stubEnv('NODE_ENV','test');
    await expect(s.repo.rehearseExport('other',day)).rejects.toThrow();
    expect(s.collection).not.toHaveBeenCalled();
  });
  it('fails closed on unmatched legacy records, financial mismatch and unknown movement',async()=>{
    const a=setup();a.data.sales=[];await expect(a.repo.rehearseExport(branchId,day)).rejects.toThrow();
    const b=setup();b.data.sales=[{...b.data.sales[0],totalPaise:999}];await expect(b.repo.rehearseExport(branchId,day)).rejects.toThrow();
    const c=setup();c.data[c.root+'/movements']=[{...c.data[c.root+'/movements'][0],batchId:'unknown'}];await expect(c.repo.rehearseExport(branchId,day)).rejects.toThrow();
  });
  it('rejects line totals that do not conserve the original paid amount',async()=>{
    const s=setup();const sale=s.data[s.root+'/sales'][0];s.data[s.root+'/sales']=[{...sale,items:[{...sale.items[0],lineTotalPaise:1}]}];
    await expect(s.repo.rehearseExport(branchId,day)).rejects.toThrow();
  });
});

describe('cross-repository POS–PBOS synthetic contract',()=>{
  it('pins the exact PBOS PR #54 parser and fixture blobs',()=>{
    for(const [path,expected] of [
      ['./__fixtures__/pbos-pos-rehearsal-contract.ts','48cc24e39b6dadeb65672aaf37b82396a0f32fee'],
      ['./__fixtures__/pbos-pos-rehearsal-snapshot.ts','095d5971d0c4ac3c729850d8764000bf32ce7033'],
      ['./__fixtures__/pos-candidate-aggregate-contract.ts','54796a75497376f50cce480ffac8bc5c2499268c']
    ]){
      const bytes=readFileSync(new URL(path,import.meta.url));
      const hash=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
      expect(hash).toBe(expected);
    }
  });
  it('round-trips actual POS synthetic checkout output through the exact PBOS consumer',async()=>{
    const {repo}=setup();
    const wire=JSON.parse(JSON.stringify(await repo.rehearseExport(branchId,day)));
    expect(wire).toEqual(posRehearsalFixture);
    const accepted=parsePosRehearsalSnapshot(wire,day);
    expect(accepted).toMatchObject({
      contract:'pos-candidate-snapshot-v1',mode:'synthetic_rehearsal_only',
      authoritative:false,recordsImported:false,productionExportAllowed:false,
      totals:{bills:1,grossCollectedPaise:1890,netRevenuePaise:1800},
      productDemand:[{productId:'p',grossUnitsSold:2}],
      inventory:[{ingredientId:'i',unit:'ml',eligibleQuantity:80}],
      dailyMovements:[{kind:'ingredient',itemId:'i',unit:'ml',movementType:'POS_CONSUME',quantityDelta:-20}]
    });
  });
  it('rejects corrupted producer output before PBOS consumption',async()=>{
    const {repo}=setup();
    const wire=JSON.parse(JSON.stringify(await repo.rehearseExport(branchId,day)));
    for(const invalid of [
      {...wire,outletId:'foreign-outlet'},
      {...wire,authoritative:true},
      {...wire,productionExportAllowed:true},
      {...wire,blockers:[]},
      {...wire,customerPhone:'synthetic'},
      {...wire,sales:{...wire.sales,totals:{...wire.sales.totals,netRevenuePaise:1}}},
      {...wire,sales:{...wire.sales,totals:{...wire.sales.totals,subtotalPaise:999999}}},
      {...wire,sales:{...wire.sales,totals:{...wire.sales.totals,refundPaise:100,netCollectionsPaise:1790,netRevenuePaise:1700}}}
    ])expect(()=>parsePosRehearsalSnapshot(invalid,day)).toThrow();
    expect(()=>parsePosRehearsalSnapshot(wire,'2026-12-11')).toThrow();
  });
});
