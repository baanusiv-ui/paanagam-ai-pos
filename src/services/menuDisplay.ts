// Display configuration is independent of the authoritative product catalogue.
export type MenuDisplay={version:number;hiddenProductIds:string[];orderedProductIds?:string[];updatedAt?:string;updatedBy?:string};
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
 return {version:v.version,hiddenProductIds:ids(v.hiddenProductIds),orderedProductIds:v.orderedProductIds===undefined?[]:ids(v.orderedProductIds),updatedAt:v.updatedAt,updatedBy:v.updatedBy};
}
export function changeMenuDisplay(previous:MenuDisplay,input:unknown,products:readonly {id:string}[],actor:string,now:string):MenuDisplay{
 if(!input||typeof input!=='object')throw Error('Invalid display settings');
 const next=input as {expectedVersion?:unknown;hiddenProductIds?:unknown;orderedProductIds?:unknown};
 if(next.expectedVersion!==previous.version)throw Error('Menu display changed; reload');
 const hiddenProductIds=ids(next.hiddenProductIds).sort();
 const orderedProductIds=ids(next.orderedProductIds===undefined?previous.orderedProductIds??[]:next.orderedProductIds);
 const catalogue=new Set(products.map(p=>p.id));
 if([...hiddenProductIds,...orderedProductIds].some(id=>!catalogue.has(id)))throw Error('Unknown display product');
 if(previous.version>=Number.MAX_SAFE_INTEGER)throw Error('Menu version exhausted');
 return {version:previous.version+1,hiddenProductIds,orderedProductIds,updatedBy:actor,updatedAt:now};
}
export function displayedProducts<T extends {id:string}>(products:readonly T[],display?:MenuDisplay):T[]{
 const hidden=new Set(display?.hiddenProductIds??[]);
 const rank=new Map(display?.orderedProductIds?.map((id,index)=>[id,index]));
 return products.filter(p=>!hidden.has(p.id)).sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
}
