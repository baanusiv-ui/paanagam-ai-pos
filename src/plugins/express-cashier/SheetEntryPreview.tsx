import React,{useState} from 'react';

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
 const schema=schemas[module];
 if(source.length>150000)throw Error('Paste at most 150 KB.');
 // Plain TSV only; fail closed for quoted or multiline clipboard cells.
 if(source.includes('"'))throw Error('Quoted or multiline cells are not supported in this preview.');
 const lines=source.replace(/\r\n/g,'\n').split('\n').filter(row=>row.trim());
 if(lines.length<2||lines.length>501)throw Error('Include the header and 1–500 data rows.');
 const header=lines[0].split('\t').map(s=>s.trim());
 const expected=[...schema.headers];
 if(header.length!==expected.length&&header.length!==expected.length+3)throw Error('Use the exact workbook headers.');
 if(header.some((h,i)=>h!==[...expected,...statusHeaders][i]))throw Error('Use the exact workbook headers.');
 const seen=new Set<string>();
 return lines.slice(1).map((line,i)=>{
  const raw=line.split('\t'),cells=raw.slice(0,expected.length).map(s=>s.trim());
  while(cells.length<expected.length)cells.push('');
  const errors:string[]=[];
  if(raw.length>header.length)errors.push('Unexpected columns');
  for(const j of schema.required)if(!cells[j])errors.push('Missing '+expected[j]);
  for(const j of schema.positive)if(!Number.isFinite(Number(cells[j]))||Number(cells[j])<=0)errors.push('Invalid '+expected[j]);
  const nonNegative=module==='Stock'?3:module==='Ingredients'?4:-1;
  if(nonNegative>=0&&cells[nonNegative]&&(!Number.isFinite(Number(cells[nonNegative]))||Number(cells[nonNegative])<0))errors.push('Invalid '+expected[nonNegative]);
  const key=JSON.stringify(schema.keys.map(j=>normalized(cells[j])));
  if(seen.has(key))errors.push('Duplicate within this paste');seen.add(key);
  return {row:i+2,cells,errors};
 });
}

export function SheetEntryPreview(){
 const [module,setModule]=useState<Module>('Products');
 const [source,setSource]=useState('');
 const [preview,setPreview]=useState<ReturnType<typeof previewSheet>|null>(null);
 const [error,setError]=useState('');
 const clear=()=>{setPreview(null);setError('')};
 return <section aria-label="Spreadsheet entry preview">
  <h2>Smart Data Entry · Preview</h2>
  <p>Open the private workbook with your Google account, then copy the header and data rows from the selected tab. This preview cannot post or change POS records.</p>
  <p><a href={SHEET} target="_blank" rel="noopener noreferrer">Open Paanagam POS Data Entry</a></p>
  <label>Module <select value={module} onChange={e=>{setModule(e.target.value as Module);setSource('');clear()}}>{Object.keys(schemas).map(m=><option key={m}>{m}</option>)}</select></label>
  <p>Required layout: {schemas[module].headers.join(' · ')}</p>
  <label>Paste spreadsheet rows<textarea rows={8} value={source} onChange={e=>{setSource(e.target.value);clear()}} maxLength={150000}/></label>
  <button type="button" disabled={!source.trim()} onClick={()=>{clear();try{setPreview(previewSheet(module,source))}catch(e){setError(e instanceof Error?e.message:'Preview unavailable')}}}>Validate draft</button>
  <button type="button" onClick={()=>{setSource('');clear()}}>Clear</button>
  {error&&<p role="alert">{error}</p>}
  {preview&&<><p role="status">{preview.filter(r=>r.errors.length===0).length} of {preview.length} rows pass basic format checks. Database matches, approvals and posting are not checked.</p>
   <div style={{overflowX:'auto'}}><table><thead><tr><th>Row</th>{schemas[module].headers.map(h=><th key={h}>{h}</th>)}<th>Preview</th></tr></thead><tbody>{preview.map(r=><tr key={r.row}><td>{r.row}</td>{r.cells.map((v,i)=><td key={i}>{v}</td>)}<td>{r.errors.join('; ')||'Format OK'}</td></tr>)}</tbody></table></div></>}
 </section>;
}
