import {openingProducts} from './openingBook';
import {registerGst,operationalOpeningAt} from './zeroOpening';
import {assertInventoryBaseline,assertFinishedInventoryDigest} from './posInventoryBaseline';
import {isBatchEligibleForConsumption} from '../engines/fifoEngine';
import {istDateKey} from '../utils/navigation';
import {verifiedPurchaseIds} from './masterReview';
import type {createOpeningStore} from './posSqlCheckoutStore';

import type {Product,Recipe} from '../types/domain';

export function cashProduct(p:Product,recipes:Recipe[]){
 if(!p.available||!p.recipeId||p.inventoryTracking==='BILLING_ONLY'||p.productType==='RESALE')return false;
 const approved=recipes.filter(r=>r.approved===true&&r.productId===p.id&&r.targetType!=='SEMI_FINISHED');
 return approved.length===1&&approved[0].id===p.recipeId&&approved[0].yieldPortions>0&&approved[0].ingredients.length>0;
}

// One scoped snapshot. The checkout transaction independently rechecks prices,
// shift, GST, exact quantities and stock before writing an acknowledgement.
export async function cashPreflight(pool:Parameters<typeof createOpeningStore>[0]){
 const branch='branch_valayapatty',root='posInventory/'+branch+'/';
 if(Date.now()<Date.parse(operationalOpeningAt))return false;
 const client=await pool.connect();
 try{
  const paths=['branches','ingredients','products','bomRecipes','posInventory',
   ...['settings','lots','finishedGoods','purchaseReceipts'].map(p=>root+p)];
  const {rows}=await client.query('select collection_path,document_id,body from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path=any($3::text[]) limit 4001',['paanagam',branch,paths]);
  if(rows.length>4000)return false;
  const list=(path:string)=>rows.filter(r=>r.collection_path===path).map(r=>({...r.body,id:r.document_id}));
  const doc=(path:string,id:string)=>list(path).find(row=>row.id===id);
  const asOf=new Date().toISOString();
  const manifest=doc('posInventory',branch),day=istDateKey(asOf);
  if(doc('branches',branch)?.active!==true||!registerGst(doc(root+'settings','gst'),manifest,day))return false;
  const ingredients=list('ingredients'),lots=list(root+'lots'),recipes=list('bomRecipes');
  assertInventoryBaseline(manifest,branch,ingredients,lots);
  assertFinishedInventoryDigest(manifest,list(root+'finishedGoods'));
  const products=openingProducts(list('products'),doc(root+'settings','opening_catalog'),recipes);
  const rates=verifiedPurchaseIds(branch,lots,list(root+'purchaseReceipts'));
  return products.some(p=>{
   const bom=recipes.find(b=>b.id===p.recipeId&&b.approved===true&&b.productId===p.id);
   return cashProduct(p,recipes)&&bom?.ingredients?.length>0&&
    bom.ingredients.every((line:{ingredientId:string})=>rates.has(line.ingredientId)&&
     lots.some(l=>l.ingredientId===line.ingredientId&&l.remainingQty>0&&isBatchEligibleForConsumption(l,branch,asOf)));
  });
 }finally{client.release()}
}
