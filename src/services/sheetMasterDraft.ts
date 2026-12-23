// New-master staging validation only. No database permissions or billing activation.
type Row={row:number;cells:string[];errors:string[]};
type Ref={id:string;name:string;unit?:string;active?:boolean};
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'');
const validId=(s:string,prefix:string)=>new RegExp('^'+prefix+'_[a-z0-9_]{1,80}$').test(s);
export function planNewMasterRows(module:'Products'|'Ingredients',rows:Row[],existing:Ref[]){
 if(!rows.length||rows.length>500||!Array.isArray(existing)||rows.some(r=>r.errors.length||r.cells.length!==6))throw Error('Correct all draft rows and load current POS references.');
 const ids=new Set(existing.map(r=>r.id)),names=new Set(existing.map(r=>norm(r.name)));
 const staged:{id:string;name:string;fields:Record<string,string|number|boolean|null>;missing:string[]}[]=[];
 for(const {row,cells:[id,name,third,category,value,action]} of rows){
  if(action==='REVIEW'||action==='')continue;
  if(action!=='NEW')throw Error('Row '+row+': use NEW for proposed new master records.');
  if(!validId(id,module==='Products'?'prod':'ing')||!norm(name)||name.length>120||!category||category.length>100||ids.has(id)||names.has(norm(name)))throw Error('Row '+row+': invalid or duplicate master identity.');
  ids.add(id);names.add(norm(name));
  if(module==='Products'){
   if(!/^\d+(\.\d{1,2})?$/.test(value)||!Number.isSafeInteger(Math.round(Number(value)*100))||Number(value)<=0||Number(value)>1000000)throw Error('Row '+row+': invalid selling price.');
   staged.push({id,name,fields:{tamilName:third,category,pricePaise:Math.round(Number(value)*100),available:false},missing:['Product type and department','Tax treatment','Allergens and vegetarian status','Approved BOM or resale mapping']});
  }else{
   if(!['g','kg','ml','l','nos'].includes(third.toLowerCase())||value&&!/^\d+(\.\d{1,6})?$/.test(value)||value&&(!Number.isFinite(Number(value))||Number(value)>1e8))throw Error('Row '+row+': invalid storage unit or reorder level.');
   staged.push({id,name,fields:{unit:third.toLowerCase(),category,reorderLevel:value?Number(value):null,costStatus:'UNCOSTED'},missing:['Perishable status and shelf life','Storage and purchase conversion','Verified supplier and purchase price']});
  }
 }
 if(!staged.length)throw Error('No rows marked NEW.');
 return staged;
}
