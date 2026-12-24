import React,{useState} from 'react';
import {parseRegistrationQueue,type QueueCandidate} from '../../services/registrationQueue';
import {IngredientRegistration} from './IngredientRegistration';
export function RegistrationQueuePaste({token}:{token:()=>Promise<string|null>}){
 const [source,setSource]=useState(''),[rows,setRows]=useState<QueueCandidate[]>([]),[selected,select]=useState<string[]>([]),[locked,setLocked]=useState<QueueCandidate[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 function parse(){setLocked(null);select([]);setRows([]);setError('');try{setRows(parseRegistrationQueue(source))}catch(e){setError(e instanceof Error?e.message:'Invalid queue')}}
 return <section aria-label="Registration queue import">
 <h3>Registration Queue · private workbook</h3>
 <p>Copy columns A:L including the header from the Registration Queue tab. Paste here, select only verified candidates, then complete metadata and approve the server review. Alternatives must not both be registered automatically.</p>
 <a href="https://docs.google.com/spreadsheets/d/15-V17ZEYT0LG7Vo9ZYZKWfWmPWcgtSZZBahWR-SnhMk/edit#gid=96014" target="_blank" rel="noreferrer">Open Registration Queue</a>
 <label>Queue TSV<textarea rows={5} value={source} disabled={busy} onChange={e=>{setSource(e.target.value);setRows([]);select([]);setLocked(null);setError('')}}/></label>
 <button type="button" disabled={busy||!source.trim()} onClick={parse}>Preview queue</button>
 {error&&<p role="alert">{error}</p>}
 {rows.length>0&&<><p>{selected.length} of {rows.length} selected. Nothing is preselected.</p>
 <div style={{maxHeight:360,overflowY:'auto'}}>{rows.map(r=><label key={r.id} style={{display:'block',padding:8}}><input type="checkbox" disabled={busy||!!locked} checked={selected.includes(r.id)} onChange={e=>select(old=>e.target.checked?[...old,r.id]:old.filter(id=>id!==r.id))}/>{r.name} · {r.fields.unit} · {r.sourceId} · {r.note}</label>)}</div>
 {!locked?<button type="button" disabled={busy||!selected.length} onClick={()=>setLocked(rows.filter(r=>selected.includes(r.id)))}>Prepare selected candidates</button>:<><button type="button" disabled={busy} onClick={()=>setLocked(null)}>Change selection</button><IngredientRegistration key={locked.map(r=>r.id).join(',')} candidates={locked} token={token} busy={busy} setBusy={setBusy}/></>}
 </>}
 </section>;
}
