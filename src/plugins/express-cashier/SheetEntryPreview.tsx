import React,{useState} from 'react';
import {adminRequest} from './OwnerAdmin';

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
 const seen=new Set<string>();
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
  const key=JSON.stringify(schema.keys.map(j=>normalized(cells[j])));
  if(seen.has(key))errors.push('Duplicate within this paste');seen.add(key);
  return {row:i+2,cells,errors};
 });
}

export function SheetEntryPreview({token}:{token:()=>Promise<string|null>}){
 const [module,setModule]=useState<Module>('Products');
 const [source,setSource]=useState('');
 const [busy,setBusy]=useState(false);
 const [preview,setPreview]=useState<ReturnType<typeof previewSheet>|null>(null);
 const [error,setError]=useState('');
 const clear=()=>{setPreview(null);setError('')};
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
  <p>Read the selected tab directly when the private workbook connection is configured, or copy its header and rows. This preview cannot post or change POS records.</p>
  <p><a href={SHEET} target="_blank" rel="noopener noreferrer">Open Paanagam POS Data Entry</a></p>
  <label>Module <select disabled={busy} value={module} onChange={e=>{setModule(e.target.value as Module);setSource('');clear()}}>{Object.keys(schemas).map(m=><option key={m}>{m}</option>)}</select></label>
  <button type="button" disabled={busy} onClick={()=>void pull()}>{busy?'Reading workbook…':'Pull from Google Sheets'}</button>
  <p>Required layout: {schemas[module].headers.join(' · ')}</p>
  <label>Paste spreadsheet rows<textarea disabled={busy} rows={8} value={source} onChange={e=>{setSource(e.target.value);clear()}} maxLength={150000}/></label>
  <button type="button" disabled={busy||!source.trim()} onClick={()=>{clear();try{setPreview(previewSheet(module,source))}catch(e){setError(e instanceof Error?e.message:'Preview unavailable')}}}>Validate draft</button>
  <button type="button" disabled={busy} onClick={()=>{setSource('');clear()}}>Clear</button>
  {error&&<p role="alert">{error}</p>}
  {preview&&<><p role="status">{preview.filter(r=>r.errors.length===0).length} of {preview.length} rows pass basic format checks. Database matches, approvals and posting are not checked.</p>
   <div style={{overflowX:'auto'}}><table><thead><tr><th>Row</th>{schemas[module].headers.map(h=><th key={h}>{h}</th>)}<th>Preview</th></tr></thead><tbody>{preview.map(r=><tr key={r.row}><td>{r.row}</td>{r.cells.map((v,i)=><td key={i}>{v}</td>)}<td>{r.errors.join('; ')||'Format OK'}</td></tr>)}</tbody></table></div></>}
 </section>;
}
