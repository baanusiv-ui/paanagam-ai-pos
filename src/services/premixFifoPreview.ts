import {consumeIngredientFIFO} from '../engines/fifoEngine';
import {convertUnitQty,parseUnitOfMeasure} from '../engines/unitConversionEngine';
import type {PurchaseBatch} from '../types/domain';

type Master={id:string;name:string;active?:boolean;unit?:string;storageUnit?:string;defaultClassification?:string;perishable?:boolean;semiFinishedRecipeId?:string};
type Snapshot={status:string;revision?:string;tabs?:Record<string,string[][]>};
type Input={batchId:string;revision:string}&({actualYieldGrams:number;actualYieldQty?:never;yieldUnit?:never}|{actualYieldGrams?:never;actualYieldQty:number;yieldUnit:'g'|'kg'|'ml'|'l'|'nos'});
const norm=(v:string)=>v.normalize('NFKC').trim().toLocaleLowerCase('en-IN').replace(/\s+/g,' ');
export function previewPremixFifo(snapshot:Snapshot,input:Input,masters:Master[],lots:PurchaseBatch[],branch:string,at:string){
 if(snapshot.status!=='ok'||snapshot.revision!==input.revision||!snapshot.tabs)throw Error('Refresh draft snapshot');
 const actual=input.actualYieldQty??input.actualYieldGrams;
 const outputUnit=input.yieldUnit??'g';
 if(!['g','kg','ml','l','nos'].includes(outputUnit)|| (outputUnit==='nos'&&!Number.isSafeInteger(actual)))throw Error('Unsupported output unit');
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(input.batchId)||!Number.isFinite(actual)||actual<=0||actual>1e8||Number(actual.toFixed(6))!==actual)throw Error('Measure actual usable output');
 const rows=(snapshot.tabs['Premix BOM']??[]).filter(r=>r[0]===input.batchId);
 const outputs=rows.filter(r=>r[2]==='Theoretical output');
 if(outputs.length!==1||!outputs[0][1]||outputs[0][3]!==outputUnit||!Number.isFinite(Number(outputs[0][4]))||Number(outputs[0][4])<=0)throw Error('Invalid output declaration');
 const output=outputs[0],theoreticalGrams=Number(output[4]);
 if((outputUnit==='nos'&&!Number.isSafeInteger(theoreticalGrams))||actual>theoreticalGrams)throw Error('Measured output exceeds declared input; review batch');
 const sources=(snapshot.tabs.Ingredients??[]);
 const outputSource=sources.find(r=>r[0]===output[1]);
 if(sources.filter(r=>r[0]===output[1]).length!==1||!outputSource||outputSource[3]!=='Premix'||outputSource[2]!==outputUnit)throw Error('Output unit must match premix master');
 const sourceRows=rows.filter(r=>r[1]&&r[2]!=='Theoretical output'&&r[2]!=='Serving issue');
 if(!sourceRows.length||sourceRows.length>100)throw Error('Invalid premix inputs');
 const seen=new Set<string>(),canonical=new Set<string>();
 const issues:string[]=[];
 const lines:{sourceId:string;name:string;masterId:string|null;quantity:number;unit:string;storageQuantity:number|null;storageUnit:string|null;costPaise:number|null;shortfall:number|null;lots:{batchId:string;qtyUsed:number;totalCostPaise:number}[]}[]=[];
 for(const row of sourceRows){
  const [,sourceId,name,unit,qty]=row,quantity=Number(qty);
  if(!sourceId||sourceId===output[1]||seen.has(sourceId)||!Number.isFinite(quantity)||quantity<=0||quantity>1e8||!['g','kg','ml','l','nos'].includes(unit))throw Error('Invalid or circular premix input');
  seen.add(sourceId);
  const source=sources.filter(s=>s[0]===sourceId);
  if(source.length!==1||norm(source[0][1])!==norm(name)||source[0][3]==='Premix'||!['g','kg','ml','l','nos'].includes(source[0][2])||!Number.isFinite(convertUnitQty({qty:quantity,fromUnit:parseUnitOfMeasure(unit)!,toUnit:parseUnitOfMeasure(source[0][2])!})))throw Error('Premix source master mismatch');
  const line={sourceId,name,masterId:null as string|null,quantity,unit,storageQuantity:null as number|null,storageUnit:null as string|null,costPaise:null as number|null,shortfall:null as number|null,lots:[] as {batchId:string;qtyUsed:number;totalCostPaise:number}[]};
  const byId=masters.filter(m=>m.id===sourceId),byName=masters.filter(m=>norm(m.name)===norm(name));
  const m=byId.length===1&&byName.length===1&&byId[0].id===byName[0].id?byId[0]:undefined;
  if(!m||m.active!==true||m.semiFinishedRecipeId||m.defaultClassification==='SEMI_FINISHED'||m.defaultClassification==='PACKAGING'||canonical.has(m.id)){
   issues.push(name+': reconcile to a unique active raw POS ingredient ID');lines.push(line);continue;
  }
  canonical.add(m.id);line.masterId=m.id;
  const storage=parseUnitOfMeasure(m.storageUnit??m.unit);
  if(!storage){issues.push(name+': incompatible storage unit');lines.push(line);continue;}
  line.storageUnit=storage;
  try{
   const amount=convertUnitQty({qty:quantity,fromUnit:parseUnitOfMeasure(unit)!,toUnit:storage});
   if(!Number.isFinite(amount)||amount<=0||(storage==='nos'&&!Number.isSafeInteger(amount))||Number(amount.toFixed(6))!==amount)throw Error('Unsupported quantity');
   line.storageQuantity=amount;
   const allocation=consumeIngredientFIFO(lots.filter(l=>!l.sourceType||l.sourceType==='PURCHASE'),branch,m.id,amount,'premix-preview',m.perishable===true,at);
   line.shortfall=allocation.shortfallQty;
   line.lots=allocation.allocations.map(x=>({batchId:x.batchId,qtyUsed:x.qtyUsed,totalCostPaise:x.totalCostPaise}));
   if(allocation.shortfallQty>0)issues.push(name+': insufficient eligible stock');
   else if(!allocation.allocations.length||allocation.allocations.some(a=>!Number.isSafeInteger(a.totalCostPaise)||a.totalCostPaise<=0))issues.push(name+': unverified lot cost');
   else line.costPaise=allocation.totalCostPaise;
  }catch{issues.push(name+': stock or cost reconciliation required');}
  lines.push(line);
 }
 const sum=lines.reduce((n,l)=>n+(l.costPaise??0),0);
 if(!Number.isSafeInteger(sum)||sum<=0)issues.push('Verified positive batch cost required');
 const batchCostPaise=issues.length?null:sum;
 return {status:'preview',batchId:input.batchId,revision:input.revision,outputId:output[1],outputName:outputSource[1],theoreticalGrams:outputUnit==='g'?theoreticalGrams:undefined,actualYieldGrams:outputUnit==='g'?actual:undefined,theoreticalQty:theoreticalGrams,actualYieldQty:actual,yieldUnit:outputUnit,lines,issues,batchCostPaise,costPerGramPaise:outputUnit==='g'&&batchCostPaise!==null?batchCostPaise/actual:null,costPerUnitPaise:batchCostPaise===null?null:batchCostPaise/actual,asOf:at,diagnosticOnly:true};
}
