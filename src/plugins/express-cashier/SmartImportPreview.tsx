import React,{useState} from 'react';
import {parsePasted,parseRecipeWorkbook,template,type ImportRow} from '../../engines/smartRecipeImport';
type Ingredient={id:string;name:string;unit:string};
const key=(s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const base=(u:string)=>(({kg:'g',l:'ml'} as Record<string,string>)[u]||u);
export function SmartImportPreview({ingredients}:{ingredients:Ingredient[]}){
 const [source,setSource]=useState('');
 const [rows,setRows]=useState<ImportRow[]>([]);
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 function preview(load:()=>ImportRow[]){setRows([]);try{setRows(load());setMessage('Preview only. No catalogue or stock changes.');}catch(e){setMessage(e instanceof Error?e.message:'Invalid import');}}
 function download(){const bytes=template();const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=url;a.download='paanagam-recipe-import.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section><h3>Smart Menu &amp; Recipe Import</h3>
 <p>Paste tab-separated template rows or select an XLSX file. PDF extraction and saving are not available in this preview.</p>
 <button type="button" onClick={download}>Download Excel template</button>
 <textarea aria-label="Paste recipe rows" rows={6} value={source} onChange={e=>{setSource(e.target.value);setRows([]);setMessage('');}}/>
 <button type="button" disabled={busy||!source.trim()} onClick={()=>preview(()=>parsePasted(source))}>Preview pasted text</button>
 <input aria-label="Recipe Excel file" type="file" accept=".xlsx" disabled={busy} onChange={async e=>{const f=e.target.files?.[0];setRows([]);if(!f)return;setBusy(true);try{if(f.size>1024*1024)throw Error('Use an XLSX under 1 MB.');const bytes=new Uint8Array(await f.arrayBuffer());preview(()=>parseRecipeWorkbook(bytes));}catch(err){setMessage(err instanceof Error?err.message:'Unable to read file');}finally{setBusy(false);e.target.value='';}}}/>
 <p role="status">{message}</p>
 {rows.length>0&&<div style={{overflowX:'auto'}}><table><thead><tr><th>Product</th><th>Ingredient</th><th>Quantity</th><th>Price INR</th><th>Master match</th></tr></thead><tbody>{rows.map((r,i)=>{
 const matches=ingredients.filter(x=>key(x.name)===key(r.ingredient));const compatible=matches.filter(x=>base(x.unit)===base(r.unit));
 return <tr key={i}><td>{r.product}</td><td>{r.ingredient}</td><td>{r.quantity} {r.unit}</td><td>{r.price||'Unspecified'}</td><td>{matches.length===0?'New ingredient — review':matches.length!==1?'Ambiguous — review':compatible.length!==1?'Unit mismatch — review':compatible[0].id}</td></tr>;
 })}</tbody></table></div>}
 </section>;
}
