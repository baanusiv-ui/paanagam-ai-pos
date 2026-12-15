import {createHash} from 'node:crypto';
import type {Product} from '../types/domain';
export const approvedDigest='8c0d41ee9dca3b7e1a186c9d8e6bee81f58c8b572deaa33cb1b1eca7d228d5a9';
type Mode='BILLING_ONLY'|'FIFO';
type Row={id:string;name:string;category:string;lines:[string,string,string][];tracking:Mode;pricePaise:number|null};
type Admin={role:string;aal:string;organizationId:string;outletId:string;userId:string;ok:boolean};
export type Book={version:number;recipes:Row[];sugarNote:string;digest:string;updatedBy:string;updatedAt:string;gst:string;openingInventoryPaise:number;openingBalancePaise:number};
export function updateBook(actor:Admin,current:Book|undefined,input:any,existing:Product[],now:string):Book{
 if(!actor.ok||actor.role!=='OWNER'||actor.aal!=='aal2'||actor.organizationId!=='paanagam'||actor.outletId!=='branch_valayapatty'||!actor.userId)throw Error('Owner required');
 const audit={updatedBy:actor.userId,updatedAt:now};
 if(typeof input?.source==='string'){
  if(current)throw Error('Already imported');
  const digest=createHash('sha256').update(input.source).digest('hex');
  if(digest!==approvedDigest)throw Error('Unexpected source');
  const data=JSON.parse(input.source);
  if(data.outlet!==actor.outletId||data.organization!==actor.organizationId||data.tab!=='HOT_BEVERAGES'||data.recipes.length!==10||
   data.recipes.some((r:Row)=>existing.some(p=>p.id===r.id||p.name.trim().toLowerCase()===r.name.toLowerCase())))throw Error('Duplicate or invalid import');
  return {...data,digest,version:1,...audit};
 }
 if(!current||current.digest!==approvedDigest||input?.expectedVersion!==current.version||!current.recipes.some(r=>r.id===input.id)||
  !['BILLING_ONLY','FIFO'].includes(input.tracking)||!(input.pricePaise===null||(Number.isSafeInteger(input.pricePaise)&&input.pricePaise>0&&input.pricePaise<=100000000)))throw Error('Invalid or stale change');
 return {...current,...audit,version:current.version+1,recipes:current.recipes.map(r=>r.id===input.id?{...r,tracking:input.tracking,pricePaise:input.pricePaise}:r)};
}
export function openingProducts(existing:Product[],book?:Book):Product[]{
 const products=existing.map(p=>({...p,available:p.available===true&&Number.isSafeInteger(p.pricePaise)&&p.pricePaise>0}));
 if(!book)return products;
 if(book.digest!==approvedDigest||book.recipes.length!==10||new Set(book.recipes.map(r=>r.id)).size!==10)throw Error('Invalid register');
 for(const r of book.recipes){
  if(products.some(p=>p.id===r.id||p.name.trim().toLowerCase()===r.name.toLowerCase()))throw Error('Catalogue collision');
  const price=r.pricePaise??0;
  products.push({id:r.id,name:r.name,sku:r.id,barcode:'',category:r.category,tamilName:'',pricePaise:price,
   available:Number.isSafeInteger(price)&&price>0,recipeId:r.id,description:'',department:'BEVERAGE',taxInclusive:false,
   taxRatePercent:0,modifiers:[],allergens:[],isVeg:true,packagingCostPaise:0,inventoryTracking:r.tracking});
 }
 return products;
}
