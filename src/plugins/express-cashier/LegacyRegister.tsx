import React from 'react';
import {useBusinessOS as useLegacyBusinessOS} from '../../store/BusinessOSContext';
import {RegisterContext} from './candidateContext';
import {ExpressCashier} from './ExpressCashier';

// Legacy fallback uses the same register UI, not the Supabase candidate backend.
// App keeps this feature opt-in and cashier-only; all existing checkout gates apply.
export function LegacyRegister(){
 const os=useLegacyBusinessOS();
 const user=os.sessionUser;
 if(!user||user.role!=='CASHIER')return null;
 return <RegisterContext.Provider value={{
  sessionUser:user,products:os.products,sales:os.sales,heldBills:os.heldBills,
  activeShift:os.activeShift,branches:os.branches,revision:'legacy',
  language:os.language,setLanguage:os.setLanguage,selectedBranchId:os.selectedBranchId,
  isOnline:os.isOnline,returnRefunds:os.returnRefunds,pettyCashExpenses:os.pettyCashExpenses,
  offlineOutbox:os.offlineOutbox,receiptPrinterConfig:os.receiptPrinterConfig,
  logout:async()=>{await os.logout();},syncOfflineOutboxNow:()=>void os.syncOfflineOutboxNow(),
  resolveRecipeImage:os.resolveRecipeImage,openNewShift:os.openNewShift,
  submitBlindShiftClose:async v=>os.submitBlindShiftClose(v),
  holdPosCart:async v=>Boolean(os.holdPosCart(v)),
  resumeHeldBill:async id=>Boolean(os.resumeHeldBill(id)),
  deleteHeldBill:os.deleteHeldBill,
  completePosSale:({phone:_phone,...v})=>os.completePosSale(v),
  sendWhatsAppReceipt:os.sendWhatsAppReceipt
 }}>
  <ExpressCashier/>
 </RegisterContext.Provider>;
}
