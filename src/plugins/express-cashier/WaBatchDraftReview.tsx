import React,{useState} from 'react';
export function WaBatchDraftReview({command}:{command:(op:string,input?:unknown)=>Promise<any>}){
 const [data,setData]=useState<any>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function refresh(){setBusy(true);setError('');try{setData(await command('waBatchDrafts'));}catch{setError('WhatsApp batch inbox unavailable.');}finally{setBusy(false);}}
 const ist=(s:string)=>new Date(s).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});
 return <section aria-label="WhatsApp batch production"><h3>WhatsApp batch production</h3><p>Messages are production drafts only. No raw stock, finished stock or finance is posted from WhatsApp.</p><button type="button" disabled={busy} onClick={()=>void refresh()}>Refresh WhatsApp batches</button><p role="status">{error|| (data?.status==='ready'?data.drafts.length+' pending for owner review':data? 'Batch inbox '+data.status:'')}</p>{data?.status==='ready'&&data.drafts.map((d:any)=><article key={d.key}><strong>{d.recipeLabel}</strong><p>Planned {d.plannedQty} {d.unit} · Actual {d.actualQty} {d.unit}</p><p>Prepared {ist(d.preparedAt)} · Expiry {ist(d.expiresAt)} IST</p><p>Reference {d.key}</p><p>Pending approval. Production posting is not released.</p></article>)}</section>;
}
