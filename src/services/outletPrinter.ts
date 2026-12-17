export type PrinterSettings={
 model:'PBX1';mode:'usb'|'android'|'browser'|'off';width:80|58;auto:boolean;
 vendor:number;product:number;version:number;
};
export const primaryPrinter:PrinterSettings={model:'PBX1',mode:'usb',width:80,auto:true,vendor:0,product:0,version:0};

export function printerSettings(value:unknown):PrinterSettings{
 if(value===undefined)return {...primaryPrinter};
 const p=value as PrinterSettings;
 if(!p||p.model!=='PBX1'||!['usb','android','browser','off'].includes(p.mode)||
  ![58,80].includes(p.width)||typeof p.auto!=='boolean'||
  ![p.vendor,p.product].every(n=>Number.isInteger(n)&&n>=0&&n<=65535)||
  !Number.isInteger(p.version)||p.version<0||p.version>=999999999)throw Error('Invalid printer preferences');
 return {model:'PBX1',mode:p.mode,width:p.width,auto:p.auto,vendor:p.vendor,product:p.product,version:p.version};
}
export function changePrinter(previous:PrinterSettings,input:unknown,access:{role:string;aal:string;organizationId:string;outletId:string;ok:boolean}){
 if(!access.ok||access.role!=='OWNER'||access.aal!=='aal2'||access.organizationId!=='paanagam'||access.outletId!=='branch_valayapatty')throw Error('Owner required');
 if(!input)throw Error('Missing printer settings');
 const next=printerSettings(input);
 if(previous.version!==next.version)throw Error('Reload printer preferences');
 if(next.mode==='usb'&&!next.vendor)throw Error('Connect the printer first');
 return {...next,version:previous.version+1};
}
