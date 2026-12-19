import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {OpeningRegister} from '../src/plugins/express-cashier/OpeningRegister';
import {EXPENSE_CATEGORIES,istToday} from '../src/services/ownerFinanceModel';
import './shell.css';
const api=window.paanagamTerminal;
function App(){
 const [info,update]=useState(),[active,set]=useState(false),[tools,open]=useState(false),[notice,say]=useState(''),[printers,list]=useState([]);
 const [busy,lock]=useState(false);
 async function leave(){await api.lock();set(false);open(false);say('')}
 useEffect(()=>{
  const refresh=async()=>{const state=await api.status();update(state);if(state.until&&state.until<=Date.now())await leave()};
  refresh();const id=setInterval(refresh,2000);return ()=>clearInterval(id);
 },[]);
 if(!info)return null;
 async function attempt(run){
  if(busy)return;lock(true);say('');
  try{await run();update(await api.status())}catch(e){say(e.message)}finally{lock(false)}
 }
 if(!active)return <main className="entry"><form onSubmit={e=>{e.preventDefault();const x=Object.fromEntries(new FormData(e.currentTarget));attempt(async()=>{await api.login(x);set(true)})}}>
 <small>PAANAGAM   /   WINDOWS   ·   ACCEPTANCE</small><h1>Valayapatty register</h1>
 {info.isolated?<><p>Device {info.device}</p><label>Staff access token<input name="token" type="password"/></label>
 <label>Terminal pairing code<input name="pairing" type="password"/></label><label>Offline PIN<input name="pin" required type="password" pattern="[0-9]{8,16}"/></label>
 <p>Leave token and pairing blank to unlock an unexpired offline session.</p></>:<p>Synthetic stock and payments only. This terminal cannot post to the live outlet. The commercial opening gate still applies.</p>}
 <button disabled={busy}>{info.isolated?'Unlock register':'Open training register'}</button><p role="alert">{notice}</p></form></main>;
 return <>
 <OpeningRegister token={async()=>null} logout={leave}/>
 <div className="deskbar"><strong>{info.isolated?'ISOLATED':'TRAINING'} · {info.status} · {info.pending} queued</strong>
 <button onClick={()=>attempt(async()=>{open(!tools);list(await api.printers())})}>Terminal</button><button onClick={leave}>Lock</button></div>
 {tools&&<aside className="tools"><button onClick={()=>open(false)}>Back to register</button><h2>Terminal settings</h2>
 <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);attempt(async()=>{await api.settings({printer:data.get('printer'),width:Number(data.get('width')),start:data.has('start')});say('Printer saved.')})}}>
 <label>Windows thermal printer<select name="printer" required defaultValue={info.printer}>{printers.map(p=><option key={p}>{p}</option>)}</select></label>
 <label>Roll width<select name="width"><option value="80">80 mm</option><option value="58">58 mm</option></select></label>
 <label><input name="start" type="checkbox"/> Start installed app with Windows</label><button disabled={busy}>Save</button>
 <button type="button" onClick={()=>attempt(async()=>say(await api.print('Paanagam • Printer test',80)))}>Test print</button></form>
 {info.role==='OWNER'&&<><button onClick={()=>attempt(async()=>say(await api.backup()?'Backup saved.':'Cancelled'))}>Save local backup</button>
 <h2>Owner ledger</h2><form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const data=Object.fromEntries(new FormData(form));attempt(async()=>{
 const r=await api.command({op:'finance',input:{...data,idempotencyKey:crypto.randomUUID(),paymentMethod:'CASH',amountPaise:Math.round(Number(data.rupees)*100),occurredOn:istToday()}});
 if(!r.ok)throw Error(r.message);form.reset();say('Saved locally. Do not enter twice.');
 })}}>
 <select name="entryType"><option value="OWNER_CAPITAL">Cash investment</option><option value="DAILY">Daily cash expense</option></select>
 <select name="category">{EXPENSE_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select>
 <input name="rupees" type="number" min="0.01" step="0.01" required placeholder="₹ amount"/>
 <input name="payee" required placeholder="Investor or supplier"/><input name="description" required placeholder="Purpose"/>
 <button disabled={busy}>Record entry</button></form></>}
 <p role="status">{notice}</p></aside>}
 </>;
}
createRoot(document.getElementById('app')).render(<App/>);

