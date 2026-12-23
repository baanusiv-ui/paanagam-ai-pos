// Draft costing only: no BOM approval, product creation, inventory or price writes.
import {convertUnitQty,parseUnitOfMeasure} from '../engines/unitConversionEngine';
type Row={row:number;cells:string[];errors:string[]};
type Product={id:string;name:string;pricePaise:number};
type Master={id:string;name:string;unit:string;issues:string[];purchase:{rate:number;date:string}|null};
export function sheetRecipeCosting(rows:Row[],products:Product[],masters:Master[]){
 if(!rows.length||rows.length>500||rows.some(r=>r.errors.length||r.cells.length!==7))throw Error('Correct every recipe row before costing.');
 const groups=new Map<string,Row[]>();
 for(const row of rows){
  const k=JSON.stringify([row.cells[0],row.cells[1]]);
  groups.set(k,[...(groups.get(k)??[]),row]);
 }
 return [...groups.values()].map(lines=>{
  const [id,version,,,,yieldText]=lines[0].cells;
  const portions=Number(yieldText);
  const matches=products.filter(p=>p.id===id);
  const p=matches.length===1?matches[0]:undefined;
  const issues:string[]=[];
  if(!p)issues.push('Product ID not uniquely found in POS');
  if(!Number.isSafeInteger(Number(version))||Number(version)<1)issues.push('Invalid recipe version');
  if(!Number.isSafeInteger(portions)||portions<1||portions>100000||lines.some(r=>Number(r.cells[5])!==portions))issues.push('Consistent whole-number yield portions required');
  const seen=new Set<string>();
  let sum=0;
  for(const {cells} of lines){
   const ingredientId=cells[2],matches=masters.filter(m=>m.id===ingredientId);
   const m=matches.length===1?matches[0]:undefined;
   if(seen.has(ingredientId)){issues.push('Duplicate ingredient '+ingredientId);continue;}
   seen.add(ingredientId);
   if(!m){issues.push('Unknown ingredient '+ingredientId);continue;}
   if(!Array.isArray(m.issues)||m.issues.includes('Inactive')||m.issues.includes('Possible duplicate')){issues.push('Ingredient requires master review: '+m.name);continue;}
   if(!m.purchase||!Number.isFinite(m.purchase.rate)||m.purchase.rate<=0||!Number.isFinite(Date.parse(m.purchase.date))){issues.push('Verified purchase price missing: '+m.name);continue;}
   const from=parseUnitOfMeasure(cells[4]),to=parseUnitOfMeasure(m.unit),qty=Number(cells[3]);
   // Do not infer pack sizes, density, or loss factors from spreadsheet text.
   if(!from||!to||!['kg','g','l','ml','nos'].includes(from)||!['kg','g','l','ml','nos'].includes(to)||!Number.isFinite(qty)||qty<=0){issues.push('Unsupported quantity or unit: '+m.name);continue;}
   try{
    const storageQty=convertUnitQty({qty,fromUnit:from,toUnit:to});
    if(!Number.isFinite(storageQty)||storageQty<=0||storageQty>1e8||(to==='nos'&&!Number.isInteger(storageQty)))throw Error('Invalid quantity');
    sum+=storageQty*m.purchase.rate;
   }catch{issues.push('Unit conversion requires review: '+m.name);}
  }
  const cost=Math.round(sum/portions);
  if(!issues.length&&(!Number.isSafeInteger(cost*3)||cost<=0))issues.push('Cost outside supported range');
  const ingredientCostPaise=issues.length?null:cost;
  return {id,version,name:p?.name??id,portions,issues,ingredientCostPaise,suggestedPricePaise:ingredientCostPaise===null?null:ingredientCostPaise*3,currentPricePaise:p?.pricePaise??null};
 });
}
