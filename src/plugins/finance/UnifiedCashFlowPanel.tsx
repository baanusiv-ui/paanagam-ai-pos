import React from 'react';
import {formatINR} from '../../utils/formatters';
import type {FinanceRow} from '../../services/ownerFinanceModel';
import type {PurchaseFinanceRow} from '../../services/purchaseFinanceModel';
import {consolidateCashFlow,type CommercialFinance} from '../../services/unifiedCashFlow';

export function UnifiedCashFlowPanel({manual,purchases,commercial,from='',to=''}:{manual:FinanceRow[]|null;purchases:PurchaseFinanceRow[]|null|undefined;commercial:CommercialFinance|null|undefined;from?:string;to?:string}){
 const totals=manual&&purchases&&commercial?consolidateCashFlow(manual,purchases,commercial,from,to):null;
 if(!totals)return <section><h2>Consolidated business funds</h2><p>Cash flow unavailable until all source ledgers are loaded.</p></section>;
 return <section aria-label="Consolidated business cash flow">
  <h2>Consolidated business funds</h2>
  <p>{totals.phase==='CAPITAL_FUNDED'?'Phase 1 · Capital-funded opening':'Phase 2 · Commercial operations'} · {from||to?'Selected-period net movement':'All recorded dates'}</p>
  <div className="fin-cards">
   <div><small>Capital received</small><strong>{formatINR(totals.capitalPaise)}</strong></div>
   <div><small>Other recorded payments</small><strong>{formatINR(totals.manualOutPaise)}</strong></div>
   {!!totals.depositPaidPaise&&<div><small>Refundable deposits paid</small><strong>{formatINR(totals.depositPaidPaise)}</strong></div>}
   <div><small>Inventory purchases paid</small><strong>{formatINR(totals.purchasePaidPaise)}</strong></div>
   <div><small>Commercial sales collections</small><strong>{formatINR(totals.salesPaise)}</strong></div>
   <div><small>Recorded refunds</small><strong>{formatINR(totals.refundPaise)}</strong></div>
   <div><small>{from||to?'Net cash / bank movement':'Recorded available cash / bank funds'}</small><strong>{totals.reviewRequired?'Review required':formatINR(totals.availablePaise)}</strong></div>
   <div><small>Recorded cash movement</small><strong>{formatINR(totals.cashPaise)}</strong></div>
   <div><small>Recorded bank / UPI movement</small><strong>{formatINR(totals.bankAndUpiPaise)}</strong></div>
   <div><small>Digital collections less refunds (clearing)</small><strong>{formatINR(totals.clearingPaise)}</strong></div>
   <div><small>Credit purchases at receipt</small><strong>{formatINR(totals.purchaseCreditPaise)}</strong></div>
  </div>
  {totals.reviewRequired&&<p role="alert">Reconcile unverified bills, journal classifications and potential duplicated expenses before relying on the consolidated balance. Potential matching manual raw-material entries: {totals.duplicateCandidates}.</p>}
  <p>{commercial?.excludedBills??0} known trial bills excluded; {commercial?.unverifiedBills??0} unmarked bills require review. Digital clearing is not a verified bank settlement. Supplier credit at receipt is not an outstanding balance. These are ledger-derived movements, not bank statements or physical drawer counts.</p>
 </section>;
}
