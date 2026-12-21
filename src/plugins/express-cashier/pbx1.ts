import type {Sale} from '../../types/domain';
import type {PrinterSettings} from '../../services/outletPrinter';
import {printText} from '../../utils/printReceipt';

type Alternate={interfaceClass:number;alternateSetting:number;endpoints:{direction:string;type:string;endpointNumber:number}[]};
type Configuration={configurationValue:number;interfaces:{interfaceNumber:number;alternates:Alternate[]}[]};
export type PrinterDevice={
 vendorId:number;productId:number;productName?:string;opened:boolean;configuration?:Configuration;
 configurations:Configuration[];open():Promise<void>;close():Promise<void>;
 selectConfiguration(value:number):Promise<void>;claimInterface(n:number):Promise<void>;
 selectAlternateInterface(n:number,setting:number):Promise<void>;releaseInterface(n:number):Promise<void>;
 transferOut(endpoint:number,bytes:Uint8Array):Promise<{status:string;bytesWritten:number}>;
};
type USB={requestDevice(options:{filters:{classCode:number}[]}):Promise<PrinterDevice>;getDevices():Promise<PrinterDevice[]>};
function usb(){
 const api=(navigator as Navigator&{usb?:USB}).usb;
 if(!api)throw Error('WebUSB unavailable. Use Android bridge or browser printing.');
 return api;
}
export async function detect(){
 const device=await usb().requestDevice({filters:[{classCode:7},{classCode:255}]});
 endpoint(device);
 return device;
}
export function endpoint(d:PrinterDevice){
 for(const cls of [7,255])for(const config of d.configurations)for(const iface of config.interfaces)for(const alt of iface.alternates){
  const out=alt.endpoints.find(e=>e.direction==='out'&&e.type==='bulk');
  if(alt.interfaceClass===cls&&out)return {config:config.configurationValue,iface:iface.interfaceNumber,alt:alt.alternateSetting,out:out.endpointNumber};
 }
 throw Error('No compatible USB printer output. Try the Android bridge.');
}
export async function connectUSB(device:PrinterDevice,data?:Uint8Array){
 const target=endpoint(device);
 let claimed=false;
 try{
  if(!device.opened)await device.open();
  if(device.configuration?.configurationValue!==target.config)await device.selectConfiguration(target.config);
  await device.claimInterface(target.iface);claimed=true;
  if(target.alt!==0)await device.selectAlternateInterface(target.iface,target.alt);
  if(data)for(let i=0;i<data.length;i+=512){
   const chunk=data.slice(i,i+512);
   const r=await device.transferOut(target.out,chunk);
   if(r.status!=='ok'||r.bytesWritten!==chunk.length)throw Error('Incomplete USB transfer');
  }
 }finally{
  if(claimed)await device.releaseInterface(target.iface).catch(()=>{});
  if(device.opened)await device.close().catch(()=>{});
 }
}
const clean=(s:unknown)=>String(s??'').replace(/[^ -~]/g,' ').replace(/ +/g,' ').trim();
const money=(n:number)=>(n/100).toFixed(2);
export function receiptText(width:58|80,sale?:Sale,copy=false){
 const columns=width===80?42:32;
 const rule='-'.repeat(columns);
 const lines=['PAANAGAM','Valayapatty, Namakkal',rule];
 if(!sale)lines.push('*** TEST PRINT - NO SALE ***','PBX1  '+width+' mm','0123456789 ABCDEFGHIJKLMNOPQRST',rule,'Check alignment and paper feed.');
 else{
  if(copy)lines.push('*** REPRINT ***');
  lines.push('Bill '+clean(sale.billNumber),clean(sale.createdAt),clean(sale.paymentStatus),rule,'ITEM / QTY x UNIT PRICE (INR)');
  for(const item of sale.items){
   lines.push(clean(item.name)||clean(item.productId));
   const left=item.qty+' x '+money(item.unitPricePaise),amount=money(item.lineTotalPaise);
   lines.push(left+' '.repeat(Math.max(1,columns-left.length-amount.length))+amount);
  }
  lines.push(rule,'TOTAL INR '+money(sale.totalPaise));
  for(const p of sale.paymentSplits)lines.push(clean(p.method)+' INR '+money(p.amountPaise));
  lines.push(rule,'Thank you for visiting Paanagam!');
 }
 return lines.flatMap(l=>l.match(new RegExp('.{1,'+columns+'}','g'))??['']).join('\n');
}
export function escpos(text:string){
 const bytes=new TextEncoder().encode(text.split('\n').map(cleanLine=>cleanLine.replace(/[^ -~]/g,' ')).join('\n')+'\n\n\n\n');
 return new Uint8Array([27,64,27,97,0,...bytes]);
}
let busy=false;
export async function sendPrint(p:PrinterSettings,sale?:Sale,copy=false){
 if(busy)throw Error('Printer busy. Check the paper and use Bills to reprint.');
 const text=receiptText(p.width,sale,copy);
 const terminal=(window as any).paanagamTerminal;
 if(terminal)return terminal.print(text,p.width);
 if(p.mode==='browser'){printText(text,p.width);return 'Browser print requested.';}
 const data=escpos(text);
 if(p.mode==='android'){
  if(!/Android/i.test(navigator.userAgent))throw Error('Android bridge requires Android.');
  const payload=btoa(Array.from(data,b=>String.fromCharCode(b)).join(''));
  if(payload.length>32000)throw Error('Receipt too long for Android bridge. Use browser print.');
  window.location.href='intent:base64,'+payload+'#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;';
  return 'Check the RawBT print service and paper.';
 }
 if(p.mode!=='usb'||!p.vendor)throw Error('PBX1 is not paired here. Use Bills to print a copy.');
 busy=true;
 let timer:number|undefined;
 try{
  const run=async()=>{
   const available=(await usb().getDevices()).filter(d=>d.vendorId===p.vendor&&d.productId===p.product);
   if(available.length!==1)throw Error('Connect exactly one approved PBX1 and grant USB access.');
   await connectUSB(available[0],data);
  };
  const work=run().finally(()=>{busy=false;});
  await Promise.race([work,new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error('USB timeout. Check paper before reprinting.')),8000);})]);
  return 'USB transfer completed. Check the paper.';
 }finally{window.clearTimeout(timer);}
}
