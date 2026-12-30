import React,{useState} from 'react';
import {parseRegistrationQueue,type QueueCandidate} from '../../services/registrationQueue';
import {IngredientRegistration} from './IngredientRegistration';
export function RegistrationQueuePaste({token}:{token:()=>Promise<string|null>}){
 const [source,setSource]=useState(''),[rows,setRows]=useState<QueueCandidate[]>([]),[selected,select]=useState<string[]>([]),[locked,setLocked]=useState<QueueCandidate[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 function parse(){setLocked(null);select([]);setRows([]);setError('');try{setRows(parseRegistrationQueue(source))}catch(e){setError(e instanceof Error?e.message:'Invalid queue')}}
 return <section aria-label="Registration queue import">
 <h3>Register ingredients</h3>
 <p>Load the private queue once, select the items you need, then review and save. Uncertain alternatives stay unselected.</p>
 <a href="https://docs.google.com/spreadsheets/d/15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk/edit#gid=96014" target="_blank" rel="noreferrer">Open Registration Queue</a>{' · '}<a href="https://docs.google.com/spreadsheets/d/15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk/export?format=tsv&gid=96014" target="_blank" rel="noreferrer">Download queue file</a>
 <label>Queue TSV<textarea style={{display:'block',width:'100%',boxSizing:'border-box'}} rows={5} value={source} disabled={busy} onChange={e=>{setSource(e.target.value);setRows([]);select([]);setLocked(null);setError('')}}/></label>
 <button type="button" disabled={busy||!source.trim()} onClick={parse}>Load queue</button>
 <label style={{display:'block'}}>Or open a TSV file <input type="file" accept=".tsv,text/tab-separated-values" disabled={busy} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;setError('');setRows([]);select([]);setLocked(null);try{if(file.size>150000)throw Error('File too large');const value=await file.text();setSource(value);setRows(parseRegistrationQueue(value))}catch(err){setError(err instanceof Error?err.message:'Invalid queue file')}finally{e.target.value=''}}}/></label>
 {error&&<p role="alert">{error}</p>}
 {rows.length>0&&<><p>{selected.length} of {rows.length} selected.</p>
 {!locked&&<div style={{display:'flex',flexWrap:'wrap',gap:8}}><button type="button" disabled={busy||!rows.some(r=>r.fields.category==='Packaging')} onClick={()=>{const group=rows.filter(r=>r.fields.category==='Packaging');select(group.map(r=>r.id));setLocked(group)}}>Review packaging batch</button><button type="button" disabled={busy} onClick={()=>select([])}>Clear selection</button></div>}
 <div style={{maxHeight:360,overflowY:'auto'}}>{rows.map(r=><label key={r.id} style={{display:'block',padding:8}}><input type="checkbox" disabled={busy||!!locked} checked={selected.includes(r.id)} onChange={e=>select(old=>e.target.checked?[...old,r.id]:old.filter(id=>id!==r.id))}/>{r.name} · {r.fields.unit} · {r.sourceId} · {r.note}</label>)}</div>
 {!locked?<button type="button" disabled={busy||!selected.length} onClick={()=>setLocked(rows.filter(r=>selected.includes(r.id)))}>Review selected</button>:<><button type="button" disabled={busy} onClick={()=>setLocked(null)}>Change selection</button><IngredientRegistration key={locked.map(r=>r.id).join(',')} candidates={locked} token={token} busy={busy} setBusy={setBusy}/></>}
 </>}
 </section>;
}
