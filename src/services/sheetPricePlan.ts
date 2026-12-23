// Existing opening-book prices only. New master products and BOMs use a separate
// release boundary. Never change the archived source, names, category or tracking.
type Row={row:number;cells:string[];errors:string[]};
type BookRow={id:string;name:string;category:string;tracking:'FIFO'|'BILLING_ONLY';pricePaise:number|null};
type Book={version:number;recipes:BookRow[]};
export type PriceChange={id:string;name:string;tracking:BookRow['tracking'];before:number|null;after:number};
export function sheetPricePlan(rows:Row[],book:Book):{version:number;changes:PriceChange[]}{
 if(!Number.isSafeInteger(book?.version)||book.version<1||!Array.isArray(book.recipes))throw Error('Current catalogue unavailable.');
 if(!rows.length||rows.length>500||rows.some(r=>r.errors.length||r.cells.length!==6))throw Error('Correct spreadsheet errors first.');
 const changes:PriceChange[]=[],seen=new Set<string>();
 for(const row of rows){
  const [id,name,,category,price,action]=row.cells;
  if(action==='REVIEW'||action==='')continue;
  if(action!=='UPDATE_PRICE')throw Error('Row '+row.row+': only UPDATE_PRICE is supported for existing opening catalogue items.');
  const matched=book.recipes.filter(p=>p.id===id);
  if(matched.length!==1||seen.has(id))throw Error('Row '+row.row+': existing opening catalogue ID required and must be unique.');
  seen.add(id);
  const p=matched[0];
  if(p.name!==name||p.category!==category||!['FIFO','BILLING_ONLY'].includes(p.tracking))throw Error('Row '+row.row+': name, category or tracking does not match current catalogue.');
  if(!/^\d+(\.\d{1,2})?$/.test(price))throw Error('Row '+row.row+': invalid INR price.');
  const after=Math.round(Number(price)*100);
  if(!Number.isSafeInteger(after)||after<1||after>100000000)throw Error('Row '+row.row+': price outside supported range.');
  if(after!==p.pricePaise)changes.push({id,name,tracking:p.tracking,before:p.pricePaise,after});
 }
 if(!changes.length)throw Error('No changed prices marked UPDATE_PRICE.');
 return {version:book.version,changes};
}
