// Bridge sheet rows to the existing audited inventory-import contract.
// No new inventory or accounting writes are implemented here.
type Master={id:string;name:string;active?:boolean;phone?:string};
type SheetRow={row:number;cells:string[];errors:string[]};
export type PurchaseDraft={ingredients:string[][];purchases:string[][]};
export function sheetPurchaseDraft(rows:SheetRow[],master:Master[],vendors:Master[],payment:string):PurchaseDraft{
 if(!['CASH','UPI','BANK','CREDIT'].includes(payment))throw Error('Select the actual payment method for every invoice in this import.');
 if(!rows.length||rows.length>500||rows.some(r=>r.errors.length||r.cells.length!==10))throw Error('Correct every purchase row before review.');
 function resolve(list:Master[],id:string,label:string){
  const found=list.filter(x=>x.id===id);
  if(found.length!==1||found[0].active===false||!found[0].name)throw Error(label+' is not a unique active POS reference.');
  return found[0];
 }
 const purchases=rows.map(({row,cells:c})=>{
  if(c[8])throw Error('Row '+row+': external batch numbers are not supported by the current POS receipt engine. Leave Batch blank only when a POS-generated lot is appropriate.');
  const supplier=resolve(vendors,c[3],'Row '+row+' supplier'),ingredient=resolve(master,c[4],'Row '+row+' ingredient');
  // Invoice line reference is a sheet deduplication aid only; POS enforces unique ingredients per invoice and generates its own lot IDs.
  return [c[0],c[2],supplier.name,supplier.phone??'',ingredient.id,ingredient.name,c[5],c[6],c[7],'',payment,c[9]];
 });
 return {ingredients:[],purchases};
}
