import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {OpeningRegister} from '../src/plugins/express-cashier/OpeningRegister';
import {EXPENSE_CATEGORIES,istToday} from '../src/services/ownerFinanceModel';
import './shell.css';
const api=window.paanagamTerminal;
// Hardware Num Lock off sends navigation key names but retains the physical code.
window.addEventListener('keydown',event=>{
 const input=event.target;
 if(!(input instanceof HTMLInputElement)||input.readOnly||event.ctrlKey||event.metaKey||event.altKey)return;
 if(!['text','password','tel'].includes(input.type))return;
 const digit=/^Numpad[0-9]$/.test(event.code)?event.code.slice(-1):event.code==='NumpadDecimal'?'.':'';
 if(!digit||event.key===digit)return;
 event.preventDefault();
 const start=input.selectionStart??input.value.length;
 const end=input.selectionEnd??start;
 if(input.maxLength>0&&input.value.length-end+start>=input.maxLength)return;
 const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
 setter.call(input,input.value.slice(0,start)+digit+input.value.slice(end));
 input.setSelectionRange(start+1,start+1);
 input.dispatchEvent(new Event('input',{bubbles:true}));
},true);
function App(){
 const [info,update]=useState(),[active,set]=useState(false),[tools,open]=useState(false),[notice,say]=useState(''),[printers,list]=useState([]);
 const cursor=React.useRef();
 const [busy,lock]=useState(false);
 async function leave(){await api.lock();set(false);open(false);say('')}
 function safeExit(){
  const pending=info?.pending??0;
  const msg=pending>0
   ? `${pending} unsynchronized transaction(s) queued. They are saved locally in SQLite and will sync on next launch. Exit Paanagam POS?`
   : 'Exit Paanagam POS? Any open cart or held bill saved locally will remain on this device.';
  if(window.confirm(msg))void api.exit();
 }
 const windowControls=<>
  <button type="button" onClick={()=>void api.minimize()} title="Minimize to taskbar">Minimize</button>
  <button type="button" onClick={()=>void api.restore()} title="Restore fullscreen landscape">Restore</button>
  <button type="button" onClick={safeExit} title="Safe exit">Exit</button>
 </>;
 useEffect(()=>{
  const refresh=async()=>{const state=await api.status();
   if(cursor.current&&state.cursor!==cursor.current&&state.signedIn)window.dispatchEvent(new Event('pos-catalogue'));
   cursor.current=state.cursor;update(state);if(!state.signedIn)set(false);else if(state.until<=state.now)await leave()};
  refresh();const id=setInterval(refresh,2000);return ()=>clearInterval(id);
 },[]);
 if(!info)return null;
 async function attempt(run){
  if(busy)return;lock(true);say('');
  try{await run();update(await api.status())}catch(e){say(e.message)}finally{lock(false)}
 }
 if(!active)return <><div className="deskbar"><strong>{info.label} · {info.status} · {info.pending} queued</strong>{windowControls}</div><main className="entry"><form onSubmit={e=>{e.preventDefault();const x=Object.fromEntries(new FormData(e.currentTarget));attempt(async()=>{const result=await api.login(x);if(result==='enrolled'){say('Owner enrollment recorded. Sign in with the assigned staff account.');return}set(true)})}}>
 <small>PAANAGAM   /   WINDOWS   ·   {info.label}</small><h1>Valayapatty register</h1>
 {info.isolated?<><p>Terminal {info.device} · {info.status}</p>
 <label>Supabase POS staff access token<input name="token" type="password" autoComplete="off"/></label>
 <label>Terminal pairing code<input name="pairing" type="password" autoComplete="off"/></label>
 <label><input type="checkbox" name="enroll"/> Enroll terminal as MFA owner</label>
 <p>For an offline session leave both fields empty. Enrollment alone cannot enable trading.</p></>:<p>Training only · Synthetic inventory and simulated business date. No real payments. {info.configured?'Enter your training PIN.':'Owner setup · Choose an 8–16 digit training PIN.'}</p>}
 <label>{info.isolated?'Staff offline PIN':'Training PIN'}<input autoFocus name="pin" required type="password" pattern="[0-9]{8,16}" onKeyDown={e=>{if(e.key==='Enter'&&e.currentTarget.form.elements.confirm){e.preventDefault();e.currentTarget.form.elements.confirm.focus()}}}/></label>
 {!info.isolated&&!info.configured&&<label>Repeat PIN<input type="password" required name="confirm"/></label>}
 <button disabled={busy}>{info.isolated?'Authenticate':'Open training register'}</button>
 {(info.isolated||info.configured)&&<button type="button" onClick={e=>{const pin=e.currentTarget.form.elements.pin.value;attempt(()=>api.switchMode(pin))}}>{info.isolated?'Return to training':'Owner · Linked terminal'}</button>}
 <p role="alert">{notice}</p></form></main></>;
 return <>
 <OpeningRegister token={async()=>null} logout={leave}/>
 <div className="deskbar"><strong>{info.label} · {info.status} · {info.pending} queued</strong>
 <button onClick={()=>attempt(async()=>{open(!tools);list(await api.printers())})}>Terminal</button><button onClick={leave}>Lock</button>{windowControls}</div>
 {tools&&<aside className="tools"><button onClick={()=>open(false)}>Back to register</button><h2>Terminal settings</h2>
 <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);attempt(async()=>{await api.settings({printer:data.get('printer'),width:Number(data.get('width')),start:data.has('start')});say('Printer saved.')})}}>
 <label>PBX1 · Windows thermal printer<select name="printer" required defaultValue={info.printer}>{printers.map(p=><option key={p}>{p}</option>)}</select></label>
 <label>Roll width<select name="width" defaultValue={info.width}><option value="80">80 mm</option><option value="58">58 mm</option></select></label>
 <label><input name="start" type="checkbox" defaultChecked={info.start}/> Start installed app with Windows</label><button disabled={busy}>Save</button>
 <button type="button" onClick={()=>attempt(async()=>say(await api.print('Paanagam PBX1 • Printer test',80)))}>Test print</button></form>
 {info.role==='OWNER'&&<>{!info.isolated&&<button onClick={()=>attempt(async()=>say(await api.backup()?'Training copy saved.':'Cancelled'))}>Save training copy</button>}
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
