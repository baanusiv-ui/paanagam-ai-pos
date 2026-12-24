// Spreadsheet BOM drafts do not participate in checkout or replace approved recipes.
type Row={row:number;cells:string[];errors:string[]};
export type BomDraft={productId:string;version:number;yieldPortions:number;lines:{ingredientId:string;quantity:number;unit:string}[]};
const id=(v:string)=>/^[A-Za-z0-9_-]{1,128}$/.test(v);
export function sheetBomDraft(rows:Row[]):BomDraft[]{
 if(!rows.length||rows.length>500||rows.some(r=>r.errors.length||r.cells.length!==7))throw Error('Correct all recipe rows before review.');
 const groups=new Map<string,BomDraft>();
 for(const {row,cells:[product,v,ingredient,q,unit,y,action]} of rows){
  if(action!=='NEW')throw Error('Row '+row+': mark all lines of the complete new recipe version NEW.');
  const version=Number(v),yieldPortions=Number(y),quantity=Number(q);
  if(!id(product)||!id(ingredient)||!/^\d+$/.test(v)||!Number.isSafeInteger(version)||version<1||version>1000000||
   !/^\d+$/.test(y)||!Number.isSafeInteger(yieldPortions)||yieldPortions<1||yieldPortions>100000||
   !/^\d+(\.\d{1,6})?$/.test(q)||!Number.isFinite(quantity)||quantity<=0||quantity>1e8||!['g','kg','ml','l','nos'].includes(unit))
   throw Error('Row '+row+': invalid ID, version, yield, quantity or unit.');
  const draft=groups.get(product)??{productId:product,version,yieldPortions,lines:[]};
  if(draft.version!==version||draft.yieldPortions!==yieldPortions||draft.lines.some(l=>l.ingredientId===ingredient))
   throw Error('Row '+row+': use one version and yield per product, with unique ingredients.');
  draft.lines.push({ingredientId:ingredient,quantity,unit});groups.set(product,draft);
 }
 if(groups.size>100)throw Error('At most 100 product drafts per review.');
 return [...groups.values()];
}
