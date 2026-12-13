import React,{useState} from 'react';
import {useBusinessOS} from '../store/BusinessOSContext';
import {canManageBomAndCosting} from '../utils/rbac';
import {effectiveBranch,istDateKey} from '../utils/navigation';
import {formatINR} from '../utils/formatters';
import {normalizeUnit} from '../engines/unitConversionEngine';
import {createResaleDraft,previewResale,ResaleDraft} from '../engines/resaleEngine';

const field='w-full border rounded-lg p-2 bg-transparent text-sm';
const initial={name:'',tamilName:'',sku:'',barcode:'',category:'',ingredientId:'',supplierId:'',storageQty:'',price:'',tax:'',taxInclusive:true,isVeg:true};
export const ResaleWorkspace:React.FC=()=>{
 const {sessionUser,selectedBranchId,products,ingredients,suppliers,batches}=useBusinessOS();
 const [form,setForm]=useState(initial),[drafts,setDrafts]=useState<ResaleDraft[]>([]),[message,setMessage]=useState(''),[qty,setQty]=useState('1');
 if(!sessionUser||!canManageBomAndCosting(sessionUser.role))return null;
 const branch=effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId),demo=!import.meta.env.PROD&&!sessionUser.isFirebaseUser;
 const ing=ingredients.find(i=>i.id===form.ingredientId);
 const scoped=drafts.filter(d=>d.branchId===branch);
 const change=(k:keyof typeof initial,v:string|boolean)=>setForm(old=>({...old,[k]:v}));
 return <section className="rounded-xl border p-4 space-y-3">
 <h2 className="font-bold">Ready-to-eat / resale items</h2><p className="text-xs opacity-70">Purchased finished products link to a canonical inventory item, its supplier and a quantity per sale. Drafts are demo-only, unavailable for real billing and not published to the website. No recipes or duplicate inventory are created.</p>
 {demo&&branch!=='ALL'&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();try{if(!form.tax.trim()||!form.price.trim())throw Error('Explicit price and GST rate required.');const price=Number(form.price);if(Math.abs(price*100-Math.round(price*100))>1e-6)throw Error('Selling price must have at most two decimal places.');const d=createResaleDraft({...form,storageQtyPerSale:Number(form.storageQty),pricePaise:Math.round(price*100),taxRatePercent:Number(form.tax)},[...products,...drafts.map(d=>d.product)],ingredients,suppliers,crypto.randomUUID(),branch);setDrafts(old=>[d,...old]);setForm(initial);setMessage('Demo resale draft prepared. Not published.');}catch(err){setMessage(String(err));}}}>
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{(['name','tamilName','sku','barcode','category'] as const).map(k=><label className="text-xs" key={k}>{k}<input className={field} value={form[k]} required={['name','sku','category'].includes(k)} onChange={e=>change(k,e.target.value)}/></label>)}
 <label className="text-xs">Purchased inventory item<select required className={field} value={form.ingredientId} onChange={e=>{const id=e.target.value;setForm(old=>({...old,ingredientId:id,supplierId:ingredients.find(i=>i.id===id)?.supplierId||'',storageQty:''}));}}><option value="">Select active purchased finished item</option>{ingredients.filter(i=>i.active!==false&&i.defaultClassification==='PURCHASED_FINISHED').map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
 <label className="text-xs">Assigned supplier<select required className={field} value={form.supplierId} onChange={e=>change('supplierId',e.target.value)}><option value="">Select assigned supplier</option>{suppliers.filter(s=>s.active!==false&&s.id===ing?.supplierId).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <label className="text-xs">Storage quantity per sale ({ing?normalizeUnit(ing.storageUnit||ing.unit):'unit'})<input type="number" min="0.000001" step="0.000001" required className={field} value={form.storageQty} onChange={e=>change('storageQty',e.target.value)}/></label>
 <label className="text-xs">Selling price ₹<input type="number" min="0.01" step="0.01" required className={field} value={form.price} onChange={e=>change('price',e.target.value)}/></label>
 <label className="text-xs">Verified tax rate %<input type="number" min="0" max="100" step="any" required className={field} value={form.tax} onChange={e=>change('tax',e.target.value)}/></label></div>
 <label className="flex gap-2 text-sm"><input type="checkbox" checked={form.taxInclusive} onChange={e=>change('taxInclusive',e.target.checked)}/>Price includes tax</label><label className="flex gap-2 text-sm"><input type="checkbox" checked={form.isVeg} onChange={e=>change('isVeg',e.target.checked)}/>Vegetarian (verify before publication)</label>
 <button className="bg-[#6B1D2F] text-white px-3 py-2 rounded-lg text-sm">Prepare resale draft</button><p className="text-xs opacity-70">If no purchased finished ingredient is available, create and classify it in Inventory first. Tax, allergens, packaging and activation require final review.</p>
 </form>}
 <p role="status" className="text-sm">{message}</p>
 {scoped.length>0&&<label className="block text-xs">Preview sale quantity<input type="number" min="1" step="1" className={field} value={qty} onChange={e=>setQty(e.target.value)}/></label>}
 {scoped.map(d=>{let result;try{result=previewResale(d,batches,ingredients,Number(qty),istDateKey(new Date().toISOString()));}catch{result=null;}return <div key={d.product.id} className="border rounded p-3 text-sm space-y-1"><strong>{d.product.name} · {d.product.sku}</strong><p>{formatINR(d.product.pricePaise)} · Unpublished draft</p>{result&&<><p>Eligible stock: {result.availableUnits} sellable units ({result.stock} {result.storageUnit})</p><p>FEFO purchase cost: {result.costPaise===null?'Unavailable / insufficient verified lots':formatINR(result.costPaise)}</p><p>Margin before packaging, labour and other costs: {result.marginBeforeOtherCostsPaise===null?'Unknown':formatINR(result.marginBeforeOtherCostsPaise)}</p></>}<button type="button" className="underline text-xs" onClick={()=>setDrafts(old=>old.filter(x=>x.product.id!==d.product.id))}>Discard local draft</button></div>;})}
 </section>;
};
