import {googleSession} from '../../supabase-runtime/google-owner-authorization.mjs';
import {createHash} from 'node:crypto';
import type {Product,Recipe} from '../types/domain';
export const approvedDigest='8c0d41ee9dca3b7e1a186c9d8e6bee81f58c8b572deaa33cb1b1eca7d228d5a9';
export const recoveredDigest='42fc6581f6da52dd5ff4a0e89b8a93158012e5e362d56471d74232ce3e044907';
export const preparedBundleDigest='7690fdda643e177dee9f4515d792106d199a143ebce66ebe37cb586b4a351af5';
export const isApprovedOpeningDigest=(digest:unknown)=>digest===approvedDigest||digest===recoveredDigest;
export function canonicalBomHash(value:unknown):string{
 const sorted=(v:unknown):unknown=>Array.isArray(v)?v.map(sorted):v!==null&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted((v as Record<string,unknown>)[k])])):v;
 return createHash('sha256').update(JSON.stringify(sorted(value))).digest('hex');
}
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
  !isApprovedOpeningDigest(book.digest)||book.recipes.some(r=>r.tracking!==mode(r.id))||
  createHash('sha256').update(JSON.stringify(source)).digest('hex')!==book.digest)throw Error('Catalogue source or tracking changed');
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
 if(!actor.ok||actor.role!=='OWNER'||(actor.aal!=='aal2'&&!(googleSession(actor)&&current&&input?.source===undefined&&input?.importPrepared===undefined))||actor.organizationId!=='paanagam'||actor.outletId!=='branch_valayapatty'||!actor.userId)throw Error('Owner required');
 const audit={updatedBy:actor.userId,updatedAt:now};
 if(typeof input?.source==='string'){
  if(current)throw Error('Already imported');
  const digest=createHash('sha256').update(input.source).digest('hex');
  if(!isApprovedOpeningDigest(digest))throw Error('Unexpected source');
  const data=JSON.parse(input.source);
  if(data.outlet!==actor.outletId||data.organization!==actor.organizationId||data.tab!=='HOT_BEVERAGES'||data.recipes.length!==10||
   data.recipes.some((r:Row)=>existing.some(p=>p.id===r.id||p.name.trim().toLowerCase()===r.name.toLowerCase())))throw Error('Duplicate or invalid import');
  const book={...data,digest,version:1,...audit};
  validateSource(book);
  return book;
 }
 if(!current||!isApprovedOpeningDigest(current.digest)||input?.expectedVersion!==current.version||!current.recipes.some(r=>r.id===input.id)||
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
// Apply the owner's price decision to the recovered outlet catalogue only.
// Preserve the archived document and defer to any subsequent explicit price edit.
export function outletPrices(book:Book|undefined){
 if(!book||book.organization!=='paanagam'||book.outlet!=='branch_valayapatty'||book.digest!==recoveredDigest||book.version<21)return book;
 const changes=(book as Book&{ownerChangeHistory?:{product:string;action:string}[]}).ownerChangeHistory??[];
 if(!Array.isArray(changes)||changes.length!==book.version-21||changes.some(c=>c.product==='hot_ginger'&&c.action==='price'))return book;
 return {...book,recipes:book.recipes.map(r=>r.id==='hot_ginger'&&r.name==='Ginger Tea'&&r.pricePaise===2000?{...r,pricePaise:1700}:r)};
}
export function openingProducts(existing:Product[],book?:Book,recipes:Recipe[]=[]):Product[]{
 const products:Product[]=existing.map(p=>({...p,inventoryTracking:undefined,available:p.available===true&&Number.isSafeInteger(p.pricePaise)&&p.pricePaise>0}));
 if(!book)return products;
 validateSource(book);
 for(const r of outletPrices(book)!.recipes){
  if(products.some(p=>p.id===r.id||p.name.trim().toLowerCase()===r.name.toLowerCase()))throw Error('Catalogue collision');
  const price=r.pricePaise??0;
  const bom=eligibleBom(r,recipes);
  const ready=r.tracking==='BILLING_ONLY'||Boolean(bom&&r.bom?.hash===bom.hash&&r.bom.id===bom.id&&r.bom.version===bom.version);
  products.push({id:r.id,name:r.name,sku:r.id,barcode:'',category:r.category,tamilName:'',pricePaise:price,
   available:ready&&Number.isSafeInteger(price)&&price>0,recipeId:bom?.id??r.id,description:'',department:'BEVERAGE',taxInclusive:false,
   taxRatePercent:0,modifiers:[],allergens:[],isVeg:true,packagingCostPaise:0,inventoryTracking:r.tracking});
 }
 return products;
}

type PreparedEntry={id:string;pricePaise:number;tracking:Mode;bomId?:string;bomHash?:string};
export function importPreparedOpeningBook(actor:Admin,current:Book|undefined,prepared:unknown,existing:Product[],now:string,recipes:Recipe[]):Book{
 const p=prepared as {payload?:unknown;digest?:unknown;sourceDigest?:unknown}|undefined;
 if(!p||typeof p.payload!=='string'||p.digest!==preparedBundleDigest||p.sourceDigest!==recoveredDigest||
  createHash('sha256').update(p.payload).digest('hex')!==preparedBundleDigest)throw Error('Prepared catalogue proof invalid');
 const data=JSON.parse(p.payload) as {source:string;entries:PreparedEntry[]};
 let next=updateBook(actor,current,{source:data.source},existing,now,recipes);
 if(next.digest!==recoveredDigest||data.entries.length!==10||new Set(data.entries.map(e=>e.id)).size!==10||
  next.recipes.some(r=>!data.entries.some(e=>e.id===r.id&&e.tracking===r.tracking)))throw Error('Prepared mapping invalid');
 for(const e of data.entries){
  if(!Number.isSafeInteger(e.pricePaise)||e.pricePaise<=0)throw Error('Unconfirmed selling price');
  next=updateBook(actor,next,{id:e.id,expectedVersion:next.version,tracking:e.tracking,pricePaise:e.pricePaise},existing,now,recipes);
  const row=next.recipes.find(r=>r.id===e.id)!;
  if(row.tracking==='FIFO'){
   const link=eligibleBom(row,recipes),bom=recipes.find(r=>r.id===e.bomId);
   if(!link||!bom||link.id!==e.bomId||canonicalBomHash(bom)!==e.bomHash)throw Error('Prepared BOM changed');
   next=updateBook(actor,next,{id:e.id,expectedVersion:next.version,tracking:e.tracking,pricePaise:e.pricePaise,action:'link',hash:link.hash},existing,now,recipes);
  }else if(e.bomId!==undefined||e.bomHash!==undefined)throw Error('Billing-only mapping changed');
 }
 if(openingProducts(existing,next,recipes).filter(p=>next.recipes.some(r=>r.id===p.id)&&p.available).length!==10)throw Error('Prepared catalogue incomplete');
 return next;
}
