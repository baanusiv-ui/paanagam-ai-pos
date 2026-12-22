import React,{useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {Recipe,OrderType,ProductSizeVariant} from '../types/domain';
import {canViewFinancialSecrets} from '../utils/rbac';
import {effectiveBranch,istDateKey} from '../utils/navigation';
import {formatINR} from '../utils/formatters';
import {buildPlanningWorkbook,buildWorkbook,parsePlanningWorkbook} from '../engines/recipeXlsx';
import {calculateRecipePlan,exportRecipeWorksheet,importRecipeWorksheet,safeCsvCell} from '../engines/recipePlanningEngine';

function download(name:string,content:string){
 const url=URL.createObjectURL(new Blob(['\uFEFF'+content],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function downloadXlsx(name:string,bytes:Uint8Array){
 const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
const field='w-full rounded border p-2 bg-transparent text-sm';
export const RecipePlanningPanel:React.FC<{recipe:Recipe}>=({recipe})=>{
 const {sessionUser,selectedBranchId,recipes,ingredients,batches,products}=useBusinessOS();
 const [servings,setServings]=useState(String(recipe.yieldPortions)),[channel,setChannel]=useState<OrderType>('DINE_IN'),[size,setSize]=useState<ProductSizeVariant>('REGULAR'),[optional,setOptional]=useState(false),[message,setMessage]=useState('');
 if(!sessionUser)return null;
 const showCost=canViewFinancialSecrets(sessionUser.role),branch=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId);
 const product=products.find(p=>p.id===recipe.productId);
 const gross=product?.sizeOptions?.find(s=>s.variant===size)?.pricePaise??product?.pricePaise??0;
 const net=product?.taxInclusive?Math.round(gross*100/(100+product.taxRatePercent)):gross;
 let plan:ReturnType<typeof calculateRecipePlan>|null=null,error='';
 try{plan=calculateRecipePlan({recipe,recipes,ingredients,batches,branchId:branch,servings:Number(servings),orderType:channel,sizeVariant:size,includeOptional:optional,netSellingPricePaise:net,day:istDateKey(new Date().toISOString())});}catch(e){error=e instanceof Error?e.message:String(e);}
 const saveTemplate=()=>{try{if(!plan)throw Error(error);download('recipe-planning-template.csv',exportRecipeWorksheet({recipeId:recipe.id,version:recipe.version,servings:Number(servings),orderType:channel,sizeVariant:size,includeOptional:optional}));}catch(e){setMessage(String(e));}};
 const saveQuantities=()=>{if(!plan)return;const header=['Ingredient','Storage unit','Net quantity','Gross quantity with loss','Eligible stock','Shortage','Preparation note'];const rows=plan.rows.map(r=>[r.name,r.unit,r.netQty,r.grossQty,r.stock,r.shortage,r.semiFinished?'Semi-finished: separate sub-recipe preparation if short':'']);download('recipe-quantity-plan.csv',[header,...rows].map(r=>r.map(safeCsvCell).join(',')).join('\r\n'));};
 const saveXlsxTemplate=()=>{try{if(!plan)throw Error(error);downloadXlsx('recipe-planning-template.xlsx',buildPlanningWorkbook({recipeId:recipe.id,version:recipe.version,servings:Number(servings),orderType:channel,sizeVariant:size,includeOptional:optional}));}catch(e){setMessage(String(e));}};
 const saveXlsxQuantities=()=>{try{if(!plan)throw Error(error);downloadXlsx('recipe-quantity-plan.xlsx',buildWorkbook([['Ingredient','Storage unit','Net quantity','Gross quantity with loss','Eligible stock','Shortage','Preparation note'],...plan.rows.map(r=>[r.name,r.unit,r.netQty,r.grossQty,r.stock,r.shortage,r.semiFinished?'Semi-finished: separate sub-recipe preparation if short':''])]));}catch(e){setMessage(String(e));}};
 return <details className="rounded-xl border p-3 space-y-3"><summary className="font-semibold cursor-pointer">Recipe quantity calculator & Excel worksheets</summary>
 <p className="text-xs opacity-70">Plan a different serving count without changing the approved recipe. Quantities reflect direct BOM lines and yield losses; shortages in semi-finished ingredients require a separate sub-recipe plan.</p>
 <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
 <label className="text-xs">Target servings<input type="number" min="1" max="100000" step="1" className={field} value={servings} onChange={e=>setServings(e.target.value)}/></label>
 <label className="text-xs">Channel<select className={field} value={channel} onChange={e=>setChannel(e.target.value as OrderType)}><option value="DINE_IN">Dine in</option><option value="TAKEAWAY">Takeaway</option><option value="ONLINE">Online</option></select></label>
 <label className="text-xs">Size<select className={field} value={size} onChange={e=>setSize(e.target.value as ProductSizeVariant)}>{['SMALL','REGULAR','LARGE'].map(s=><option key={s}>{s}</option>)}</select></label></div>
 <label className="flex gap-2 text-sm"><input type="checkbox" checked={optional} onChange={e=>setOptional(e.target.checked)}/>Include optional ingredients</label>
 {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}
 {plan&&<><p className="text-xs">Scale: {plan.factor.toFixed(4)} × standard yield {recipe.yieldPortions}</p><div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th>Ingredient</th><th>Net</th><th>Gross with loss</th><th>Eligible stock</th><th>Shortage</th></tr></thead><tbody>{plan.rows.map(r=><tr key={r.ingredientId} className="border-b"><td className="py-2">{r.name}{r.semiFinished?' (semi-finished)':''}</td><td>{r.netQty} {r.unit}</td><td>{r.grossQty} {r.unit}</td><td>{r.stock}</td><td>{r.shortage}</td></tr>)}</tbody></table></div>
 {showCost&&<div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs"><div>Estimated production cost<br/><strong>{plan.totalCostPaise===null?'Incomplete':formatINR(plan.totalCostPaise)}</strong></div><div>Net sales estimate<br/><strong>{plan.revenuePaise===null?'No menu price':formatINR(plan.revenuePaise)}</strong></div><div>Estimated profit before other expenses<br/><strong>{plan.grossProfitPaise===null?'Unavailable':formatINR(plan.grossProfitPaise)}</strong></div><div>Ingredient food cost %<br/><strong>{plan.complete&&net>0?plan.cost.foodCostPercent+'%':'Unavailable'}</strong></div><div>Target ingredient cost %<br/><strong>{plan.cost.targetFoodCostPercent}%</strong></div><div>Net price at target total-cost ratio<br/><strong>{plan.complete?formatINR(plan.cost.recommendedSellingPricePaise):'Unavailable'}</strong></div></div>}
 {showCost&&!plan.complete&&<p className="text-xs text-amber-700">Incomplete cost inputs: {plan.cost.uncostedIngredientIds.length} uncosted ingredient(s). Price/profit recommendations are withheld.</p>}
 </>}
 <div className="flex flex-wrap gap-2 text-xs"><button type="button" disabled={!plan} className="border rounded px-3 py-2 disabled:opacity-40" onClick={saveTemplate}>Download planning template (.csv)</button><button type="button" disabled={!plan} className="border rounded px-3 py-2 disabled:opacity-40" onClick={saveQuantities}>Export quantities (.csv)</button><label className="border rounded px-3 py-2 cursor-pointer">Import planning CSV<input className="sr-only" type="file" accept=".csv,text/csv" onChange={async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;try{if(file.size>4096)throw Error('Use the one-row planning template.');const data=importRecipeWorksheet(await file.text(),recipes);if(data.recipeId!==recipe.id)throw Error('Select the matching recipe first.');if(!window.confirm(`Preview v${data.version} · ${data.servings} servings · ${data.orderType} · ${data.sizeVariant} · optional items ${data.includeOptional?'included':'excluded'}. Apply to this plan only?`))return;setServings(String(data.servings));setChannel(data.orderType);setSize(data.sizeVariant);setOptional(data.includeOptional);setMessage('Planning inputs loaded. No recipe or inventory changed.');}catch(err){setMessage(String(err));}}}/></label></div>
 <div className="flex flex-wrap gap-2 text-xs"><button type="button" disabled={!plan} className="border rounded px-3 py-2 disabled:opacity-40" onClick={saveXlsxTemplate}>Download Excel template (.xlsx)</button><button type="button" disabled={!plan} className="border rounded px-3 py-2 disabled:opacity-40" onClick={saveXlsxQuantities}>Export quantities (.xlsx)</button><label className="border rounded px-3 py-2 cursor-pointer">Import planning XLSX<input className="sr-only" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;try{if(file.size>1024*1024)throw Error('Workbook exceeds 1 MB.');const data=parsePlanningWorkbook(new Uint8Array(await file.arrayBuffer()),recipes);if(data.recipeId!==recipe.id)throw Error('Select the matching recipe first.');if(!window.confirm(`Preview v${data.version} · ${data.servings} servings · ${data.orderType} · ${data.sizeVariant} · optional items ${data.includeOptional?'included':'excluded'}. Apply to this plan only?`))return;setServings(String(data.servings));setChannel(data.orderType);setSize(data.sizeVariant);setOptional(data.includeOptional);setMessage('Excel planning inputs loaded. No recipe or inventory changed.');}catch(err){setMessage(String(err));}}}/></label></div>
 <p role="status" className="text-xs">{message}</p><p className="text-xs opacity-70">Native XLSX supports the single-row planning template only; CSV remains available. Bulk recipe-master XLSX import is not included. Estimates do not post stock, menu prices or production.</p>
 </details>;
};
