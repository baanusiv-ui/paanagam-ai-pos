import {createContext,useContext} from 'react';
import type {CartLineInput} from '../../engines/posEngine';
import type {Product,Sale,Shift,HeldBill,Language,PaymentSplit,ReceiptPrinterConfig,DenominationCount,OrderType} from '../../types/domain';
export type RegisterState={
 sessionUser:{uid:string;branchId:string;role:'OWNER';name:string};
 products:Product[];sales:Sale[];heldBills:HeldBill[];activeShift?:Shift;
 branches:{id:string;pettyCashFloatPaise:number}[];revision:string;
};
type Cart={lines:CartLineInput[];orderType:OrderType;discountPercent:number};
type Context=RegisterState & {
 language:Language;setLanguage:(l:Language)=>void;selectedBranchId:string;isOnline:boolean;
 returnRefunds:never[];pettyCashExpenses:never[];offlineOutbox:{status:string}[];
 receiptPrinterConfig:ReceiptPrinterConfig;
 logout:()=>void;syncOfflineOutboxNow:()=>void;
 resolveRecipeImage:(o:unknown)=>{url:string};
 recordRefund:(saleId:string,previous:number,input:unknown)=>Promise<boolean>;
 openNewShift:(cash:number,petty:number)=>void;
 submitBlindShiftClose:(v:{denominations:DenominationCount;countedPettyCashPaise:number;remarks:string})=>Promise<{ok:boolean;error?:string}>;
 holdPosCart:(v:Cart & {label:string})=>Promise<boolean>;
 resumeHeldBill:(id:string)=>Promise<boolean>;deleteHeldBill:(id:string)=>void;
 completePosSale:(v:Cart & {txId:string;splits:PaymentSplit[];phone:string|null})=>Promise<{ok:boolean;sale?:Sale;error?:string}>;
 sendWhatsAppReceipt:(v:unknown)=>Promise<{ok:boolean;item?:{status:string}}>;
};
export const RegisterContext=createContext<Context|null>(null);
export function useBusinessOS(){
 const value=useContext(RegisterContext);
 if(!value)throw Error('Verified register required');
 return value;
}
