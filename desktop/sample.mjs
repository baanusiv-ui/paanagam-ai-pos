import {commercialOpeningAt} from '../src/services/zeroOpening.ts';
import {reconcileInventoryBaseline,finishedInventoryDigest} from '../src/services/posInventoryBaseline.ts';
import {org,outlet as branchId,root} from './protocol.mjs';
export function demoActor(now=Date.now()){
 return {ok:true,userId:'training',role:'OWNER',aal:'aal2',organizationId:org,outletId:branchId,issued:now,until:now+900000};
}
export async function sample(t){
 const mode=t.get('mode');
 if(mode&&mode!=='training')throw Error('Training profile required');
 // Only the isolated training clock advances. Linked sessions always use real time.
 if(mode==='training'){
  const offset=Math.max(0,Date.parse(commercialOpeningAt)+1800000-Date.now());
  if(Number(t.get('trainingOffset')||0)<offset)t.set('trainingOffset',offset);
 }
 if(t.get('sample'))return;
 const now='2026-12-19T00:00:00.000Z';
 const ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
const product={id:'p',sku:'01',barcode:'',name:'Tea',tamilName:'',category:'Tea',pricePaise:1000,taxRatePercent:5,taxInclusive:false,recipeId:'r',packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'BEVERAGE',modifiers:[]};
const recipe={id:'r',productId:'p',version:1,yieldPortions:1,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:'i',qtyPerBatch:10,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
const lot={id:'lot',branchId,ingredientId:'i',supplierId:'synthetic-supplier',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'OPENING',status:'ACTIVE'};


 product.taxRatePercent=0;
 await t.transaction(()=>{
  t.put('posInventory',branchId,{branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'synthetic',preparedBy:'one',verifiedBy:'two',legacyWritesFrozen:true,...reconcileInventoryBaseline(branchId,[ingredient],[lot]),finishedDigest:finishedInventoryDigest([])});
  t.put('branches',branchId,{active:true,pettyCashFloatPaise:0});
  t.put('users','training',{active:true,role:'OWNER',uid:'training',branchId});
  t.put(root+'/settings','gst',{mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'training',validThrough:'2099-01-01',revision:'training'});
  for(const [path,row] of [['products',product],['bomRecipes',recipe],['ingredients',ingredient],[root+'/lots',lot]])t.put(path,row.id,row);
  t.set('sample','1');
 });
}
