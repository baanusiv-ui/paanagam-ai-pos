import {sheetBomDraft,type BomDraft} from '../../services/sheetBomDraft';
import {IngredientRegistration} from './IngredientRegistration';
import {DisabledProductSave} from './DisabledProductSave';
import {planNewMasterRows} from '../../services/sheetMasterDraft';
import React,{useState} from 'react';
import {adminRequest} from './OwnerAdmin';
import {sheetPricePlan} from '../../services/sheetPricePlan';
import {sheetRecipeCosting} from '../../services/sheetRecipeCosting';
import {sheetPurchaseDraft,type PurchaseDraft} from '../../services/sheetPurchaseDraft';

const SHEET='https://docs.google.com/spreadsheets/d/15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk/edit';
const schemas={
 Products:{headers:['Product ID','Product Name','Tamil Name','Category','Selling Price INR','Action'],required:[1,3,4],positive:[4],keys:[1]},
 Ingredients:{headers:['Ingredient ID','Name','Storage Unit','Category','Reorder Level','Action'],required:[1,2,3],positive:[],keys:[1]},
 Recipes:{headers:['Product ID','Recipe Version','Ingredient ID','Quantity per Batch','Unit','Yield Portions','Action'],required:[0,1,2,3,4,5],positive:[1,3,5],keys:[0,1,2]},
 Purchases:{headers:['Invoice Reference','Line Reference','Date','Supplier ID','Ingredient ID','Quantity','Purchase Unit','Unit Rate INR','Batch','Expiry'],required:[0,1,2,3,4,5,6,7],positive:[5,7],keys:[0,1]},
 Suppliers:{headers:['Supplier ID','Name','Phone','GSTIN','Action'],required:[1],positive:[],keys:[1]},
 Stock:{headers:['Count Reference','Date','Ingredient ID','Physical Quantity','Unit','Reason'],required:[0,1,2,3,4,5],positive:[],keys:[0,2]},
 Expenses:{headers:['Entry Reference','Date','Category','Description','Amount INR','Payment Mode'],required:[0,1,2,4,5],positive:[4],keys:[0]},
 Investments:{headers:['Entry Reference','Date','Asset','Description','Amount INR','Payment Mode'],required:[0,1,2,4,5],positive:[4],keys:[0]},
} as const;
type Module=keyof typeof schemas;
const normalized=(s:string)=>s.trim().toLowerCase();
const statusHeaders=['POS Status','POS Reference','Error'];

export function previewSheet(module:Module,source:string){
 if(source.length>150000)throw Error('Paste at most 150 KB.');
 // Plain TSV fallback; API rows are validated without delimiter conversion.
 if(source.includes('"'))throw Error('Use plain unquoted TSV or pull directly from Google Sheets.');
 const lines=source.replace(/\r\n/g,'\n').split('\n').filter(row=>row.trim()).map(row=>row.split('\t'));
 return previewRows(module,lines);
}
export function previewRows(module:Module,lines:unknown[][]){
 const schema=schemas[module];
 if(lines.length<2||lines.length>501||JSON.stringify(lines).length>150000)throw Error('Include the header and 1–500 data rows, at most 150 KB.');
 const header=lines[0].map(s=>String(s??'').trim());
 const expected=[...schema.headers];
 if(header.length!==expected.length&&header.length!==expected.length+3)throw Error('Use the exact workbook headers.');
 if(header.some((h,i)=>h!==[...expected,...statusHeaders][i]))throw Error('Use the exact workbook headers.');
 const seen=new Map<string,number>();
 const keyFor=(row:unknown[])=>JSON.stringify(schema.keys.map(j=>normalized(String(row[j]??''))));
 for(const row of lines.slice(1)){const k=keyFor(row);seen.set(k,(seen.get(k)??0)+1)}
 const isoDate=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 return lines.slice(1).map((line,i)=>{
  const raw=line,cells=raw.slice(0,expected.length).map(s=>String(s??'').trim());
  while(cells.length<expected.length)cells.push('');
  const errors:string[]=[];
  if(raw.length>header.length)errors.push('Unexpected columns');
  for(const j of schema.required)if(!cells[j])errors.push('Missing '+expected[j]);
  for(const j of schema.positive)if(!/^\d+(\.\d+)?$/.test(cells[j])||!Number.isFinite(Number(cells[j]))||Number(cells[j])<=0)errors.push('Invalid '+expected[j]);
  if(module==='Products'&&!/^\d+(\.\d{1,2})?$/.test(cells[4]))errors.push('Price must be in INR with up to two decimals');
  if(module==='Recipes'&&!/^\d+$/.test(cells[1]))errors.push('Recipe version must be an integer');
  for(const cell of cells)if(cell.length>1000||/[\r\n\t]/.test(cell)||/^[=+@]/.test(cell))errors.push('Unsupported cell content');
  const nonNegative=module==='Stock'?3:module==='Ingredients'?4:-1;
  if(nonNegative>=0&&cells[nonNegative]&&(!Number.isFinite(Number(cells[nonNegative]))||Number(cells[nonNegative])<0))errors.push('Invalid '+expected[nonNegative]);
  for(const j of module==='Purchases'?[2,9]:['Stock','Expenses','Investments'].includes(module)?[1]:[])if(cells[j]&&!isoDate(cells[j]))errors.push('Use a valid YYYY-MM-DD '+expected[j]);
  if(module==='Purchases'&&isoDate(cells[2])&&isoDate(cells[9])&&cells[9]<cells[2])errors.push('Expiry before purchase date');
  if((seen.get(keyFor(cells))??0)>1)errors.push('Duplicate within this paste');
  return {row:i+2,cells,errors};
 });
}

export function SheetEntryPreview({token,command}:{token:()=>Promise<string|null>;command:(op:string,input?:unknown)=>Promise<any>}){
 const [module,setModule]=useState<Module>('Products');
 const [source,setSource]=useState('');
 const [busy,setBusy]=useState(false);
 const [preview,setPreview]=useState<ReturnType<typeof previewSheet>|null>(null);
 const [error,setError]=useState('');
 const [referenceNotes,setReferenceNotes]=useState<Record<number,string>>({});
 const [payment,setPayment]=useState('');
 const [receiptReview,setReceiptReview]=useState<{draft:PurchaseDraft;token:string;totalPaise:number;invoices:{supplier:string;invoiceNumber:string;invoiceDate:string;payment:string;totalPaise:number;lines:{name:string;quantity:number;purchaseUnit:string;rate:number;netPaise:number;expiryDate?:string}[]}[]}|null>(null);
 const [postingResult,setPostingResult]=useState('');
 const [newMasters,setNewMasters]=useState<ReturnType<typeof planNewMasterRows>|null>(null);
 const [pricePlan,setPricePlan]=useState<ReturnType<typeof sheetPricePlan>|null>(null);
 const [bomReview,setBomReview]=useState<{drafts:BomDraft[];requestId:string;token:string}|null>(null);
 const [costing,setCosting]=useState<ReturnType<typeof sheetRecipeCosting>|null>(null);
 const clear=()=>{setBomReview(null);setNewMasters(null);setPricePlan(null);setCosting(null);setPreview(null);setError('');setReferenceNotes({});setReceiptReview(null);setPayment('');setPostingResult('')};
 function changeCell(row:number,column:number,value:string){
  if(!preview)return;
  const rows=preview.map((r,i)=>r.cells.map((cell,j)=>i===row&&j===column?value:cell));
  setReferenceNotes({});setReceiptReview(null);setCosting(null);setPricePlan(null);setNewMasters(null);setBomReview(null);
  try{setPreview(previewRows(module,[[...schemas[module].headers],...rows]));setError('')}
  catch(e){setError(e instanceof Error?e.message:'Invalid draft')}
 }
 async function checkReferences(){
  if(!preview)return;
  setBusy(true);setReferenceNotes({});setError('');
  try{
   const [catalogue,menu,stock]=await Promise.all([adminRequest(token,'catalogue'),adminRequest(token,'billingMenu'),adminRequest(token,'stock')]);
   if(!Array.isArray(catalogue?.ingredients)||!Array.isArray(menu?.products)||!Array.isArray(stock?.suppliers))throw Error('POS reference lists unavailable');
   const match=(list:{id:string;name:string}[],value:string)=>list.find(x=>x.id===value);
   const notes:Record<number,string>={};
   for(const r of preview){
    const a=r.cells,findProduct=(id:string)=>match(menu.products,id),findIngredient=(id:string)=>match(catalogue.ingredients,id);
    const note:string[]=[];
    if(module==='Products'){
     const byId=menu.products.filter((x:{id:string})=>x.id===a[0]),byName=menu.products.filter((x:{name:string})=>normalized(x.name)===normalized(a[1]));
     const p=byId[0]??byName[0];
     if(byId.length>1||byName.length>1||(p&&a[0]&&p.id!==a[0])||(p&&normalized(p.name)!==normalized(a[1]))||(byId[0]&&byName[0]&&byId[0].id!==byName[0].id))note.push('Product identity conflict · correct the ID/name before approval');
     else if(p)note.push('Existing product · '+p.id+' · Current ₹'+(p.pricePaise/100).toFixed(2)+' · Draft ₹'+Number(a[4]).toFixed(2)+(Math.round(Number(a[4])*100)===p.pricePaise?' · Price unchanged':' · Price change requires approval'));
     else note.push('New product candidate · approval required');
    }
    if(module==='Ingredients'){
     const i=findIngredient(a[0])??catalogue.ingredients.find((x:{name:string})=>normalized(x.name)===normalized(a[1]));
     note.push(i?'Existing ingredient · '+i.id+' · '+i.unit:'New ingredient candidate · approval required');
    }
    if(module==='Recipes'){note.push(findProduct(a[0])?'Product ID found':'Unknown product ID',findIngredient(a[2])?'Ingredient ID found':'Unknown ingredient ID')}
    if(module==='Purchases'){note.push(match(stock.suppliers,a[3])?'Supplier ID found':'Unknown supplier ID',findIngredient(a[4])?'Ingredient ID found':'Unknown ingredient ID')}
    if(module==='Suppliers'){note.push(match(stock.suppliers,a[0])||stock.suppliers.some((x:{name:string})=>normalized(x.name)===normalized(a[1]))?'Existing supplier':'New supplier candidate')}
    if(module==='Stock')note.push(findIngredient(a[2])?'Ingredient ID found':'Unknown ingredient ID');
    if(!note.length)note.push('Finance reference not checked');
    notes[r.row]=note.join(' · ');
   }
   setReferenceNotes(notes);
  }catch(e){setError(e instanceof Error?e.message:'POS reference check unavailable')}
  finally{setBusy(false)}
 }
 async function reviewNewMasters(){
  if(!preview||(module!=='Products'&&module!=='Ingredients'))return;
  setBusy(true);setError('');setNewMasters(null);
  try{
   const result=await adminRequest(token,module==='Products'?'billingMenu':'catalogue');
   const refs=module==='Products'?result?.products:result?.ingredients;
   if(!Array.isArray(refs))throw Error('Current POS references unavailable.');
   setNewMasters(planNewMasterRows(module,preview,refs));
  }catch(e){setError(e instanceof Error?e.message:'New master review unavailable')}
  finally{setBusy(false)}
 }
 async function reviewPrices(){
  if(module!=='Products'||!preview)return;
  setBusy(true);setError('');setPricePlan(null);setPostingResult('');
  try{
   const catalogue=await adminRequest(token,'catalogue');
   setPricePlan(sheetPricePlan(preview,catalogue.book));
  }catch(e){setError(e instanceof Error?e.message:'Price review unavailable')}
  finally{setBusy(false)}
 }
 async function approvePrices(){
  if(module!=='Products'||!preview||!pricePlan||busy)return;
  const plan=pricePlan;
  if(!window.confirm('Save '+plan.changes.length+' reviewed selling-price changes? Each item is saved separately.'))return;
  setBusy(true);setError('');setPricePlan(null);setPostingResult('');
  let saved=0;
  try{
   const fresh=await adminRequest(token,'catalogue');
   const checked=sheetPricePlan(preview,fresh.book);
   if(JSON.stringify(checked)!==JSON.stringify(plan))throw Error('Catalogue changed. Review again.');
   let version=plan.version;
   for(const change of plan.changes){
    const result=await adminRequest(token,'editCatalogue',{expectedVersion:version,id:change.id,tracking:change.tracking,pricePaise:change.after});
    if(result?.version!==version+1)throw Error('Save outcome unconfirmed.');
    version=result.version;saved++;
   }
   setPostingResult(saved+' price changes saved. Reopen Menu to verify.');
   setReferenceNotes({});
  }catch(e){setError(saved+' confirmed saved. '+(e instanceof Error?e.message:'Save outcome unknown')+' Refresh catalogue and review before retrying.')}
  finally{setBusy(false)}
 }
 async function reviewBomDrafts(){
  if(module!=='Recipes'||!preview)return;
  setBusy(true);setError('');setBomReview(null);setPostingResult('');
  try{
   const response=await adminRequest(token,'reviewBomDrafts',{drafts:sheetBomDraft(preview)});
   if(response?.status==='not_configured')throw Error('Restricted BOM draft saving is not configured.');
   if(response?.status!=='review'||!Array.isArray(response.drafts)||!response.requestId||!response.token)throw Error('BOM review unavailable.');
   setBomReview(response);
  }catch(e){setError(e instanceof Error?e.message:'BOM review unavailable')}
  finally{setBusy(false)}
 }
 async function saveBomDrafts(){
  if(!bomReview||busy||!window.confirm('Save these immutable BOM draft versions? Existing approved recipes and billing will not change.'))return;
  setBusy(true);setError('');setPostingResult('');
  try{
   const response=await adminRequest(token,'saveBomDrafts',{drafts:bomReview.drafts,requestId:bomReview.requestId,token:bomReview.token});
   if(!['saved','already_saved'].includes(response?.status)||response.requestId!==bomReview.requestId||response.count!==bomReview.drafts.length)throw Error('BOM save unconfirmed.');
   setPostingResult(response.count+' BOM draft versions saved. Separate recipe approval is required.');setBomReview(null);
  }catch(e){setError(e instanceof Error?e.message:'BOM save unconfirmed')}
  finally{setBusy(false)}
 }
 async function reviewRecipeCosts(){
  if(module!=='Recipes'||!preview)return;
  setBusy(true);setError('');setCosting(null);
  try{
   const [catalogue,menu]=await Promise.all([adminRequest(token,'catalogue'),adminRequest(token,'billingMenu')]);
   if(!Array.isArray(catalogue?.review?.masters)||!Array.isArray(menu?.products))throw Error('Verified POS costing data unavailable.');
   setCosting(sheetRecipeCosting(preview,menu.products,catalogue.review.masters));
  }catch(e){setError(e instanceof Error?e.message:'Recipe costing unavailable')}
  finally{setBusy(false)}
 }
 async function reviewPurchases(){
  if(module!=='Purchases'||!preview)return;
  setBusy(true);setError('');setReceiptReview(null);setPostingResult('');
  try{
   const master=await command('inventoryImport');
   if(!Array.isArray(master?.master)||!Array.isArray(master?.vendors))throw Error('Current POS purchase references unavailable.');
   const draft=sheetPurchaseDraft(preview,master.master,master.vendors,payment);
   const result=await command('inventoryImport',{draft});
   if(result?.error)throw Error(result.error);
   if(typeof result?.token!=='string'||!Number.isSafeInteger(result.totalPaise)||result.totalPaise<=0||!Array.isArray(result.invoices)||!result.invoices.length||result.invoices.some((i:any)=>!Array.isArray(i.lines)||!i.lines.length))throw Error('POS did not return an authoritative purchase preview.');
   setReceiptReview({draft,token:result.token,totalPaise:result.totalPaise,invoices:result.invoices});
  }catch(e){setError(e instanceof Error?e.message:'Purchase review unavailable')}
  finally{setBusy(false)}
 }
 async function approvePurchases(){
  if(!receiptReview||busy)return;
  if(!window.confirm('Post these reviewed actual purchase invoices and their FIFO and finance entries?'))return;
  const review=receiptReview;
  setBusy(true);setError('');setReceiptReview(null);
  try{
   const result=await command('inventoryImport',{draft:review.draft,confirm:review.token});
   if(result?.error)throw Error(result.error);
   if(!result?.posted)throw Error('Posting not confirmed. Check Import History before retrying.');
   setPreview(null);setSource('');setReferenceNotes({});setPayment('');
   setPostingResult('Purchase posting confirmed. Review Import History and current stock.');
  }catch(e){setError((e instanceof Error?e.message:'Posting outcome unknown')+' Check Import History before retrying.');}
  finally{setBusy(false)}
 }
 async function pull(){
  clear();setBusy(true);
  try{
   const result=await adminRequest(token,'sheetPull',{module});
   if(result?.status!=='ok')throw Error(result?.status==='not_configured'?'Google Sheets access is not configured. Use paste instead.':result?.status==='too_large'?'Workbook tab exceeds the draft limit.':'Could not read the private workbook.');
   if(!Array.isArray(result.rows))throw Error('Invalid workbook response.');
   setSource('');setPreview(previewRows(module,result.rows));
  }catch(e){setError(e instanceof Error?e.message:'Sheet pull unavailable')}
  finally{setBusy(false)}
 }
 return <section aria-label="Spreadsheet entry preview">
  <h2>Smart Data Entry · Preview</h2>
  <p>Read the selected tab directly when the private workbook connection is configured, or copy its header and rows. Purchases can be posted only after an authoritative POS review and explicit owner confirmation. Existing opening-catalogue prices may also be saved after explicit review. Other modules remain draft-only.</p>
  <p><a href={SHEET} target="_blank" rel="noopener noreferrer">Open Paanagam POS Data Entry</a></p>
  <label>Module <select disabled={busy} value={module} onChange={e=>{setModule(e.target.value as Module);setSource('');clear()}}>{Object.keys(schemas).map(m=><option key={m}>{m}</option>)}</select></label>
  <button type="button" disabled={busy} onClick={()=>void pull()}>{busy?'Reading workbook…':'Pull from Google Sheets'}</button>
  <p>Required layout: {schemas[module].headers.join(' · ')}</p>
  <label>Paste spreadsheet rows<textarea disabled={busy} rows={8} value={source} onChange={e=>{setSource(e.target.value);clear()}} maxLength={150000}/></label>
  <button type="button" disabled={busy||!source.trim()} onClick={()=>{clear();try{setPreview(previewSheet(module,source))}catch(e){setError(e instanceof Error?e.message:'Preview unavailable')}}}>Validate draft</button>
  <button type="button" disabled={busy} onClick={()=>{setSource('');clear()}}>Clear</button>
  {error&&<p role="alert">{error}</p>}
  {postingResult&&<p role="status">{postingResult}</p>}
  {preview&&<><p role="status">{preview.filter(r=>r.errors.length===0).length} of {preview.length} rows pass basic format checks. Only draft format checks; not an authorization to post.</p>
   <button type="button" disabled={busy} onClick={()=>void checkReferences()}>Check POS references</button>
   {(module==='Products'||module==='Ingredients')&&<section>
    <p>Mark genuinely new records NEW. Review identity and required fields. Product creation requires a separate server review and explicit owner approval.</p>
    <button type="button" disabled={busy||preview.some(r=>r.errors.length>0)} onClick={()=>void reviewNewMasters()}>Validate new master candidates</button>
    {newMasters&&module==='Ingredients'&&<IngredientRegistration key={JSON.stringify(newMasters)} candidates={newMasters} token={token} busy={busy} setBusy={setBusy}/>}
    {newMasters&&module==='Products'&&<DisabledProductSave key={JSON.stringify(newMasters)} candidates={newMasters} token={token} busy={busy} setBusy={setBusy}/>}
    {newMasters&&<table><thead><tr><th>ID / Name</th><th>Draft fields</th><th>Required before release</th></tr></thead><tbody>{newMasters.map(m=><tr key={m.id}><td>{m.id} · {m.name}</td><td>{Object.entries(m.fields).map(([k,v])=>k+': '+String(v??'Pending')).join(' · ')}</td><td>{m.missing.join('; ')}</td></tr>)}</tbody></table>}
   </section>}
   {module==='Products'&&<section>
    <p>To change an existing opening-catalogue price, enter its exact ID, name and category and mark Action as UPDATE_PRICE. REVIEW rows are not saved. New products use the separate disabled-product creation review above. BOM activation is not available here.</p>
    <button type="button" disabled={busy||preview.some(r=>r.errors.length>0)} onClick={()=>void reviewPrices()}>Review price updates</button>
    {pricePlan&&<><p>Catalogue revision {pricePlan.version}. Saves are individually audited, not an atomic batch; an error stops remaining updates.</p><ul>{pricePlan.changes.map(p=><li key={p.id}>{p.name} · {p.before===null?'Unset':'₹'+(p.before/100).toFixed(2)} → ₹{(p.after/100).toFixed(2)}</li>)}</ul><button type="button" disabled={busy} onClick={()=>void approvePrices()}>Approve and save reviewed prices</button></>}
   </section>}
   {module==='Recipes'&&<section>
    <p>Draft ingredient cost based on verified posted purchases only. Enter actual gross ingredient quantities and whole-number yield portions. No loss factors, energy, labour, packaging or stock approval are inferred. Suggested price = ingredient cost × 3; owner decides the selling price.</p>
    <button type="button" disabled={busy||preview.some(r=>r.errors.length>0)} onClick={()=>void reviewRecipeCosts()}>Calculate draft recipe costs</button>
    <p>For draft saving, mark all ingredient lines of a complete new version NEW. A saved draft does not replace an approved BOM.</p>
    <button type="button" disabled={busy||preview.some(r=>r.errors.length>0)} onClick={()=>void reviewBomDrafts()}>Server review for BOM draft</button>
    {bomReview&&<><ul>{bomReview.drafts.map(d=><li key={d.productId}>{d.productId} · Version {d.version} · Yield {d.yieldPortions}<ul>{d.lines.map(l=><li key={l.ingredientId}>{l.ingredientId} · {l.quantity} {l.unit}</li>)}</ul></li>)}</ul><button type="button" disabled={busy} onClick={()=>void saveBomDrafts()}>Confirm and save BOM drafts</button></>}
    {costing&&<table><thead><tr><th>Product / version</th><th>Ingredient cost per portion</th><th>Suggested price</th><th>Current price</th><th>Review</th></tr></thead><tbody>{costing.map(r=><tr key={JSON.stringify([r.id,r.version])}><td>{r.name} / {r.version}</td><td>{r.ingredientCostPaise===null?'Pending':'₹'+(r.ingredientCostPaise/100).toFixed(2)}</td><td>{r.suggestedPricePaise===null?'Pending':'₹'+(r.suggestedPricePaise/100).toFixed(2)}</td><td>{r.currentPricePaise===null?'Unknown':'₹'+(r.currentPricePaise/100).toFixed(2)}</td><td>{r.issues.join('; ')||'Draft costing only'}</td></tr>)}</tbody></table>}
   </section>}
   {module==='Purchases'&&<section>
    <p>Import invoices sharing one actual payment method. POS generates lot IDs; external batch identifiers are not supported. Review exact invoice details before posting.</p>
    <label>Actual payment method <select value={payment} disabled={busy} onChange={e=>{setPayment(e.target.value);setReceiptReview(null)}}><option value="">Select payment</option>{['CASH','UPI','BANK','CREDIT'].map(v=><option key={v}>{v}</option>)}</select></label>
    <button type="button" disabled={busy||!payment||preview.some(r=>r.errors.length>0)} onClick={()=>void reviewPurchases()}>Review purchases in POS</button>
    {receiptReview&&<><p>Server-validated total: ₹{(receiptReview.totalPaise/100).toFixed(2)}</p><ul>{receiptReview.invoices.map((invoice,i)=><li key={i}>{invoice.supplier} · {invoice.invoiceNumber} · {invoice.invoiceDate} · {invoice.payment} · ₹{(invoice.totalPaise/100).toFixed(2)}<ul>{invoice.lines.map((line,j)=><li key={j}>{line.name} · {line.quantity} {line.purchaseUnit} × ₹{line.rate} = ₹{(line.netPaise/100).toFixed(2)}{line.expiryDate?' · Expiry '+line.expiryDate:''}</li>)}</ul></li>)}</ul><button type="button" disabled={busy} onClick={()=>void approvePurchases()}>Approve and post purchases</button></>}
   </section>}
   <div style={{overflowX:'auto'}}><table><thead><tr><th>Row</th>{schemas[module].headers.map(h=><th key={h}>{h}</th>)}<th>Preview</th><th>POS reference review</th></tr></thead><tbody>{preview.map((r,rowIndex)=><tr key={r.row}><td>{r.row}</td>{r.cells.map((v,i)=><td key={i}><input aria-label={schemas[module].headers[i]+' row '+r.row} disabled={busy} value={v} onChange={e=>changeCell(rowIndex,i,e.target.value)}/></td>)}<td>{r.errors.join('; ')||'Format OK'}</td><td>{referenceNotes[r.row]??'Not checked'}</td></tr>)}</tbody></table></div></>}
 </section>;
}
