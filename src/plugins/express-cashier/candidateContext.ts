import {createContext,useContext} from 'react';
import type {MenuDisplay} from '../../services/menuDisplay';
import type {useBusinessOS as useLegacyBusinessOS} from '../../store/BusinessOSContext';
type Legacy = ReturnType<typeof useLegacyBusinessOS>;
import type {CartLineInput} from '../../engines/posEngine';
import type {Product,Sale,Shift,HeldBill,Language,PaymentSplit,ReceiptPrinterConfig,DenominationCount,OrderType} from '../../types/domain';
import type {PrinterSettings} from '../../services/outletPrinter';
export type RegisterState={
 overview?:import('./Operations').Overview;
 printer?:PrinterSettings;
 sessionUser:{uid:string;branchId:string;role:'OWNER'|'CASHIER'|'BRANCH_MANAGER'|'INVENTORY_MANAGER';name:string};
 commercialOpeningAt?:string;openingDelayMs?:number;firstShiftZero?:boolean;openingBusy?:boolean;
 checking?:boolean;readFailed?:boolean;recheck?:()=>void;
 menuDisplay?:MenuDisplay;
 products:Product[];sales:Sale[];heldBills:HeldBill[];activeShift?:Shift;
 branches:{id:string;pettyCashFloatPaise:number}[];revision:string;
};
type Cart={lines:CartLineInput[];orderType:OrderType;discountPercent:number};
type Context=Omit<RegisterState,'sessionUser'> & {
 sessionUser:Pick<NonNullable<Legacy['sessionUser']>,'uid'|'branchId'|'role'|'name'>;
 language:Language;setLanguage:(l:Language)=>void;selectedBranchId:string;isOnline:boolean;
 returnRefunds:Legacy['returnRefunds'];pettyCashExpenses:Legacy['pettyCashExpenses'];offlineOutbox:{status:string}[];
 savePrinter?:(settings:PrinterSettings)=>Promise<PrinterSettings>;
 receiptPrinterConfig:ReceiptPrinterConfig;
 logout:()=>void|Promise<void>;syncOfflineOutboxNow:()=>void;
 resolveRecipeImage:(o:Parameters<Legacy['resolveRecipeImage']>[0])=>{url:string};
 saveMenuDisplay?:(expectedVersion:number,hiddenProductIds:string[],orderedProductIds:string[],layout:import("../../services/menuDisplay").Layout)=>Promise<boolean>;
 manageCatalogue?:import('./OpeningCatalogue').Manage;
 inventoryImport?:(input?:unknown)=>Promise<any>;
 purchase?:(input:unknown)=>Promise<unknown>;
 stock?:()=>Promise<import('./Receiving').Stock>;
 receive?:(input:unknown)=>Promise<boolean>;
 recordRefund?:(saleId:string,previous:number,input:unknown)=>Promise<boolean>;
 openNewShift:(cash:number,petty:number)=>void;
 submitBlindShiftClose:(v:{denominations:DenominationCount;countedPettyCashPaise:number;remarks:string})=>Promise<{ok:boolean;error?:string}>;
 holdPosCart:(v:Cart & {label:string})=>Promise<boolean>;
 resumeHeldBill:(id:string)=>Promise<boolean>;deleteHeldBill:(id:string)=>void;
 completePosSale:(v:Cart & {txId:string;splits:PaymentSplit[];phone:string|null})=>Promise<{ok:boolean;sale?:Sale;error?:string}>;
 sendWhatsAppReceipt:(v:Parameters<Legacy['sendWhatsAppReceipt']>[0])=>Promise<{ok:boolean;item?:{status:string}}>;
};
export const RegisterContext=createContext<Context|null>(null);
export function useBusinessOS(){
 const value=useContext(RegisterContext);
 if(!value)throw Error('Verified register required');
 return value;
}
