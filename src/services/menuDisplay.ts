// Display configuration is independent of the authoritative product catalogue.
export type Layout={rows?:number;columns?:number;categories?:Record<string,string>};
function layout(v:Layout):Required<Layout>{
 const {rows=4,columns=6,categories={}}=v;
 if(!Number.isInteger(rows)||rows<2||rows>6||!Number.isInteger(columns)||columns<3||columns>8)
  throw Error('Invalid billing grid');
 if(!categories||typeof categories!=='object'||Array.isArray(categories)||Object.keys(categories).length>1000)
  throw Error('Invalid categories');
 const entries=Object.entries(categories);
 for(const [id,label] of entries){
  if(!validId(id)||Object.hasOwn(Object.prototype,id)||typeof label!=='string'||!label.trim()||label.length>48||
    label.trim().toUpperCase()==='ALL'||/[\x00-\x1f]/.test(label))throw Error('Invalid category');
 }
 return {rows,columns,categories:Object.fromEntries(entries.map(([id,label])=>[id,label.trim()]))};
}
export function billingCategory(product:{id:string;category:string},display?:Layout){
 const map=display?.categories;
 return map&&Object.hasOwn(map,product.id)?map[product.id]:product.category;
}
export type MenuDisplay=Layout & {version:number;hiddenProductIds:string[];orderedProductIds?:string[];updatedAt?:string;updatedBy?:string};
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(v);
function ids(v:unknown):string[]{
 if(!Array.isArray(v)||v.length>1000||!v.every(validId)||new Set(v).size!==v.length)throw Error('Invalid display product IDs');
 return [...v];
}
export function readMenuDisplay(value:unknown):MenuDisplay{
 if(value===undefined)return {version:0,hiddenProductIds:[]};
 if(!value||typeof value!=='object')throw Error('Invalid menu display');
 const v=value as MenuDisplay;
 if(!Number.isSafeInteger(v.version)||v.version<1)throw Error('Invalid menu version');
 return {...layout(v),version:v.version,hiddenProductIds:ids(v.hiddenProductIds),orderedProductIds:v.orderedProductIds===undefined?[]:ids(v.orderedProductIds),updatedAt:v.updatedAt,updatedBy:v.updatedBy};
}
export function changeMenuDisplay(previous:MenuDisplay,input:unknown,products:readonly {id:string}[],actor:string,now:string):MenuDisplay{
 if(!input||typeof input!=='object')throw Error('Invalid display settings');
 const next=input as Layout & {expectedVersion?:unknown;hiddenProductIds?:unknown;orderedProductIds?:unknown};
 if(next.expectedVersion!==previous.version)throw Error('Menu display changed; reload');
 const hiddenProductIds=ids(next.hiddenProductIds).sort();
 const orderedProductIds=ids(next.orderedProductIds===undefined?previous.orderedProductIds??[]:next.orderedProductIds);
 const grid=layout({...previous,...next});
 const catalogue=new Set(products.map(p=>p.id));
 if([...hiddenProductIds,...orderedProductIds,...Object.keys(grid.categories)].some(id=>!catalogue.has(id)))throw Error('Unknown display product');
 if(previous.version>=Number.MAX_SAFE_INTEGER)throw Error('Menu version exhausted');
 return {...grid,version:previous.version+1,hiddenProductIds,orderedProductIds,updatedBy:actor,updatedAt:now};
}
export function displayedProducts<T extends {id:string}>(products:readonly T[],display?:MenuDisplay):T[]{
 const hidden=new Set(display?.hiddenProductIds??[]);
 const rank=new Map(display?.orderedProductIds?.map((id,index)=>[id,index]));
 return products.filter(p=>!hidden.has(p.id)).sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
}

// Only presentation fields are persisted. Never restore identity, products or prices.
export function outletMenuCache(branch:string,uid:string,confirmed?:MenuDisplay){
 const key='pos:billing-menu:v1:paanagam:'+encodeURIComponent(branch)+':'+encodeURIComponent(uid);
 try{
  if(confirmed){
   if(confirmed.version===0){localStorage.removeItem(key);return confirmed}
   const {updatedBy,updatedAt,...layout}=readMenuDisplay(confirmed);
   localStorage.setItem(key,JSON.stringify(layout));
   return layout;
  }
  const raw=localStorage.getItem(key);
  return raw?readMenuDisplay(JSON.parse(raw)):undefined;
 }catch{return undefined}
}
