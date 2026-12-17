import React,{useState} from 'react';
import type {PrinterSettings as Settings} from '../../services/outletPrinter';
import {connectUSB,detect,sendPrint,type PrinterDevice} from './pbx1';
import {Dialog} from './dialogs';

export function PrinterSettings({current,save,close}:{current:Settings;save:(p:Settings)=>Promise<Settings>;close:()=>void}){
 const [p,set]=useState(current);
 const [selected,choose]=useState<PrinterDevice>();
 const [status,say]=useState('');
 const [busy,lock]=useState(false);
 async function run(action:()=>Promise<string>){
  if(busy)return;
  lock(true);say('');
  try{say(await action());}
  catch(e){say(e instanceof Error&&e.name==='Error'?e.message:'USB permission or interface unavailable. Check OTG, allow access and close other print apps.');}
  finally{lock(false);}
 }
 async function persist(value:Settings){
  try{set(await save(value));}
  catch{throw Error('Settings were not saved. Reload and verify owner access.');}
 }
 return <Dialog label="Printer Settings">
  <h2>Printer Settings</h2>
  <p>PBX1 · Valayapatty · {current.mode==='off'?'Disconnected':current.mode==='usb'&&!current.vendor?'Pairing required':current.mode.toUpperCase()}</p>
  <label>Output <select disabled={busy} value={p.mode} onChange={e=>set({...p,mode:e.target.value as Settings['mode']})}>
   <option value="usb">USB Type-C OTG / WebUSB</option><option value="android">Android · RawBT</option>
   <option value="browser">Windows / browser print</option><option value="off">Disconnected</option>
  </select></label>
  <label> Paper <select disabled={busy} value={p.width} onChange={e=>set({...p,width:Number(e.target.value) as 80|58})}>
   <option value="80">80 mm</option><option value="58">58 mm</option>
  </select></label>
  <p><label><input type="checkbox" disabled={busy} checked={p.auto} onChange={e=>set({...p,auto:e.target.checked})}/> Print after confirmed payment</label></p>
  {p.mode==='usb'&&<><p>Attach the powered PBX1 with a data OTG cable. Select only the receipt printer. Allow USB on each till.</p>
  <div className="xc-actions">
   <button disabled={busy} onClick={()=>run(async()=>{choose(undefined);const d=await detect();choose(d);return (d.productName||'USB printer')+' · '+d.vendorId.toString(16)+':'+d.productId.toString(16);})}>Detect</button>
   <button disabled={busy||!selected} onClick={()=>run(async()=>{
    if(!selected)throw Error('Detect the printer first.');
    await connectUSB(selected);
    await persist({...p,vendor:selected.vendorId,product:selected.productId});
    return 'USB interface claimed and released. Test print to verify ESC/POS.';
   })}>Connect</button>
  </div></>}
  {p.mode==='android'&&<p>Install and configure RawBT for the USB printer on this device. Android may require a tap to hand off a print.</p>}
  <div className="xc-actions">
   <button disabled={busy||p.mode==='off'||(p.mode==='usb'&&!p.vendor)} onClick={()=>run(async()=>{await persist(p);return 'Outlet preferences saved.';})}>Save</button>
   <button disabled={busy||p.mode==='off'} onClick={()=>run(()=>sendPrint(p))}>Test Print</button>
   <button disabled={busy} onClick={()=>run(async()=>{await persist({...p,mode:'off',vendor:0,product:0});choose(undefined);return 'Outlet printing disabled. Revoke USB permission in browser settings if needed.';})}>Disconnect</button>
   <button disabled={busy} onClick={close}>Close</button>
  </div>
  <p role="status">{busy?'Working…':status}</p>
 </Dialog>;
}
