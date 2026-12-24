import React,{useEffect,useState} from 'react';

type Row=string[];
type Snapshot={status:string;checkedAt?:string;revision?:string;counts?:Record<string,number>;tabs?:Record<string,Row[]>;warnings?:{id:string;code:string}[]};
const columns:Record<string,string[]>={
 Products:['ID','Name','Tamil','Category','Price INR','Action','Status','Reference','Error'],
 Ingredients:['ID','Name','Unit','Category','Reorder level','Action','Status','Reference','Error'],
 Recipes:['Product ID','Version','Ingredient ID','Quantity','Unit','Yield','Action','Status','Reference','Error'],
 'Kitchen SOP':['ID','Stage','Recipe','Method','QC','Allergens'],
 'Premix BOM':['Batch','Ingredient ID','Ingredient','Unit','Quantity','Status']
};
const messages:Record<string,string>={
 disabled:'Automatic recipe sync is disabled.',
 not_configured:'Google Sheets reader credentials are not configured.',
 not_started:'Waiting for first valid snapshot.',
 invalid_snapshot:'Workbook validation failed. Correct the source before review.',
 unavailable:'Google Sheets or owner access unavailable.'
};

export function RecipeDraftReview({load}:{load:()=>Promise<Snapshot>}){
 const [data,setData]=useState<Snapshot>({status:'not_started'});
 const [tab,setTab]=useState('Products'),[search,setSearch]=useState(''),[tick,reload]=useState(0);
 useEffect(()=>{
  let active=true;let timeout:ReturnType<typeof setTimeout>;
  const refresh=async()=>{
   try{const next=await load();if(active)setData(next);}
   catch{if(active)setData({status:'unavailable'});}
   finally{if(active)timeout=setTimeout(refresh,60000);}
  };
  void refresh();
  return()=>{active=false;clearTimeout(timeout)};
 },[load,tick]);
 const rows=(data.status==='ok'?data.tabs?.[tab]??[]:[]).filter(row=>row.some(value=>String(value).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
 return <section aria-label="Recipe draft review">
  <h3>Google Sheet recipe drafts</h3>
  <p>Read-only preview. Nothing here posts a product, approves a price, or adjusts inventory.</p>
  <button type="button" onClick={()=>reload(x=>x+1)}>Refresh preview</button>
  <p role="status">{data.status==='ok'?'Validated draft snapshot':messages[data.status]??'Snapshot unavailable'}{data.checkedAt?' · '+new Date(data.checkedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):''}</p>
  {data.status==='ok'&&<>
   <p>Revision: {data.revision?.slice(0,12)}</p>
   <div className="ops-grid">{Object.entries(data.counts??{}).map(([key,value])=><article key={key}>{key}<h3>{value}</h3></article>)}</div>
   <details><summary>Review warnings ({data.warnings?.length??0})</summary>{data.warnings?.map((w,i)=><p key={i}>{w.id} · {w.code}</p>)}</details>
   <nav aria-label="Draft sections" style={{display:'flex',flexWrap:'wrap',gap:8}}>{Object.keys(columns).map(name=><button type="button" key={name} aria-pressed={tab===name} onClick={()=>{setTab(name);setSearch('')}}>{name}</button>)}</nav>
   <label>Search drafts <input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   <p>{rows.length} matching rows</p>
   <div style={{overflowX:'auto',maxHeight:'65vh'}}><table style={{width:'100%',textAlign:'left',borderCollapse:'collapse'}}><thead><tr>{columns[tab].map((h,i)=><th key={i} scope="col" style={{padding:8}}>{h}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{columns[tab].map((_,j)=><td key={j} style={{padding:8,verticalAlign:'top',minWidth:90,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{row[j]??''}</td>)}</tr>)}</tbody></table></div>
   <p>Before publishing: match existing POS ingredient IDs, validate serving yields and FIFO purchase rates, approve the final recipe and selling price.</p>
  </>}
 </section>;
}
