import {createHash} from 'node:crypto';
import type {Product,Recipe} from '../types/domain';
export const approvedDigest='8c0d41ee9dca3b7e1a186c9d8e6bee81f58c8b572deaa33cb1b1eca7d228d5a9';
type Mode='BILLING_ONLY'|'FIFO';
type Row={bom?:{id:string;version:number;hash:string};id:string;name:string;category:string;lines:[string,string,string][];tracking:Mode;pricePaise:number|null};
const blackChai=new Set(['hot_lemon','hot_lemon_ginger','hot_sulaimani']);
const mode=(id:string):Mode=>blackChai.has(id)?'BILLING_ONLY':'FIFO';
function validateSource(book:Book){
 // PostgreSQL JSONB reorders object keys. Rebuild only the immutable import fields.
 const recipes=book.recipes.map(({id,name,category,lines})=>({id,name,category,lines,tracking:mode(id),pricePaise:null}));
 const source={tab:'HOT_BEVERAGES',gid:'499518696',organization:'paanagam',outlet:'branch_valayapatty',gst:book.gst,
  openingInventoryPaise:book.openingInventoryPaise,openingBalancePaise:book.openingBalancePaise,sugarNote:book.sugarNote,recipes};
 if(book.organization!==source.organization||book.outlet!==source.outlet||book.tab!==source.tab||book.gid!==source.gid||
  book.digest!==approvedDigest||book.recipes.some(r=>r.tracking!==mode(r.id))||
  createHash('sha256').update(JSON.stringify(source)).digest('hex')!==approvedDigest)throw Error('Catalogue source or tracking changed');
}
export function eligibleBom(row:Row,recipes:Recipe[]){
 const choices=recipes.filter(r=>r.productId===row.id&&r.approved===true&&r.targetType!=='SEMI_FINISHED');
 if(row.tracking!=='FIFO'||choices.length!==1)return;
 const bom=choices[0];
 if(!Number.isSafeInteger(bom.version)||bom.version<1||!bom.ingredients?.length||!(bom.yieldPortions>0))return;
 return {id:bom.id,version:bom.version,hash:createHash('sha256').update(JSON.stringify(bom)).digest('hex')};
}
type Admin={role:string;aal:string;organizationId:string;outletId:string;userId:string;ok:boolean};
export type Book={tab?:string;gid?:string;organization?:string;outlet?:string;version:number;recipes:Row[];sugarNote:string;digest:string;updatedBy:string;updatedAt:string;gst:string;openingInventoryPaise:number;openingBalancePaise:number};
export function updateBook(actor:Admin,current:Book|undefined,input:any,existing:Product[],now:string,recipes:Recipe[]=[]):Book{
 if(!actor.ok||actor.role!=='OWNER'||actor.aal!=='aal2'||actor.organizationId!=='paanagam'||actor.outletId!=='branch_valayapatty'||!actor.userId)throw Error('Owner required');
 const audit={updatedBy:actor.userId,updatedAt:now};
 if(typeof input?.source==='string'){
  if(current)throw Error('Already imported');
  const digest=createHash('sha256').update(input.source).digest('hex');
  if(digest!==approvedDigest)throw Error('Unexpected source');
  const data=JSON.parse(input.source);
  if(data.outlet!==actor.outletId||data.organization!==actor.organizationId||data.tab!=='HOT_BEVERAGES'||data.recipes.length!==10||
   data.recipes.some((r:Row)=>existing.some(p=>p.id===r.id||p.name.trim().toLowerCase()===r.name.toLowerCase())))throw Error('Duplicate or invalid import');
  const book={...data,digest,version:1,...audit};
  validateSource(book);
  return book;
 }
 if(!current||current.digest!==approvedDigest||input?.expectedVersion!==current.version||!current.recipes.some(r=>r.id===input.id)||
  input.tracking!==mode(input.id)||!(input.pricePaise===null||(Number.isSafeInteger(input.pricePaise)&&input.pricePaise>0&&input.pricePaise<=100000000)))throw Error('Invalid or stale change');
 validateSource(current);
 const rows=current.recipes.map(r=>{
  if(r.id!==input.id)return r;
  if(input.action==='link'||input.action==='unlink'){
   const bom=eligibleBom(r,recipes);
   if(r.tracking!=='FIFO'||(input.action==='link'&&(!bom||input.hash!==bom.hash)))throw Error('Approved recipe changed');
   return {...r,bom:input.action==='link'?bom:undefined};
  }
  if(input.action!==undefined)throw Error('Unknown edit');
  return {...r,pricePaise:input.pricePaise};
 });
 return {...current,...audit,version:current.version+1,recipes:rows};
}
export function openingProducts(existing:Product[],book?:Book,recipes:Recipe[]=[]):Product[]{
 const products:Product[]=existing.map(p=>({...p,inventoryTracking:undefined,available:p.available===true&&Number.isSafeInteger(p.pricePaise)&&p.pricePaise>0}));
 if(!book)return products;
 validateSource(book);
 for(const r of book.recipes){
  if(products.some(p=>p.id===r.id||p.name.trim().toLowerCase()===r.name.toLowerCase()))throw Error('Catalogue collision');
  const price=r.pricePaise??0;
  const bom=eligibleBom(r,recipes);
  const ready=r.tracking==='BILLING_ONLY'||Boolean(bom&&r.bom?.hash===bom.hash&&r.bom.id===bom.id);
  products.push({id:r.id,name:r.name,sku:r.id,barcode:'',category:r.category,tamilName:'',pricePaise:price,
   available:ready&&Number.isSafeInteger(price)&&price>0,recipeId:bom?.id??r.id,description:'',department:'BEVERAGE',taxInclusive:false,
   taxRatePercent:0,modifiers:[],allergens:[],isVeg:true,packagingCostPaise:0,inventoryTracking:r.tracking});
 }
 return products;
}
