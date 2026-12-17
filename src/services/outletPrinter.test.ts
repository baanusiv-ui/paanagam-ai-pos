import {it,expect,vi} from 'vitest';
import {primaryPrinter,changePrinter,printerSettings} from './outletPrinter';
import {endpoint,connectUSB,receiptText,escpos,type PrinterDevice} from '../plugins/express-cashier/pbx1';
const owner={ok:true,role:'OWNER',aal:'aal2',organizationId:'paanagam',outletId:'branch_valayapatty'};
it('only permits scoped AAL2 owner changes with the current preference version',()=>{
 const input={...primaryPrinter,width:58,vendor:1234,product:5678};
 expect(changePrinter(primaryPrinter,input,owner)).toMatchObject({width:58,version:1});
 for(const patch of [{role:'CASHIER'},{role:'BRANCH_MANAGER'},{ok:false},{aal:'aal1'},{outletId:'other'},{organizationId:'other'}])
  expect(()=>changePrinter(primaryPrinter,input,{...owner,...patch})).toThrow();
 for(const patch of [{width:60},{version:1},{mode:'network'},{product:-1},{vendor:0}])
  expect(()=>changePrinter(primaryPrinter,{...input,...patch},owner)).toThrow();
 expect(printerSettings(undefined).width).toBe(80);
});
it('test print requires no sale and ESC/POS content cannot inject control commands',()=>{
 for(const width of [80,58] as const){
  const text=receiptText(width);
  expect(text).toContain('TEST PRINT - NO SALE');
  expect(text.split('\n').every(line=>line.length<=(width===80?42:32))).toBe(true);
  expect([...escpos(text+'\x1b\x1d')].slice(5)).not.toContain(27);
 }
});
it('rejects missing bulk output, releases interfaces after short writes and closes on permission denial',async()=>{
 const close=vi.fn(async()=>{}),releaseInterface=vi.fn(async()=>{});
 const device={opened:true,configurations:[],close,releaseInterface,selectConfiguration:async()=>{},claimInterface:async()=>{},transferOut:async()=>({status:'ok',bytesWritten:0})} as unknown as PrinterDevice;
 expect(()=>endpoint(device)).toThrow();
 device.configurations=[{configurationValue:1,interfaces:[{interfaceNumber:4,alternates:[{interfaceClass:7,alternateSetting:0,endpoints:[{direction:'out',type:'bulk',endpointNumber:3}]}]}]}];
 await expect(connectUSB(device,new Uint8Array([1]))).rejects.toThrow();
 expect(releaseInterface).toHaveBeenCalledWith(4);
 device.claimInterface=async()=>{throw Error('Denied');};
 await expect(connectUSB(device)).rejects.toThrow('Denied');
 expect(close).toHaveBeenCalledTimes(2);
});
