import React from 'react';
import {formatINR} from '../../utils/formatters';
import {summarizePurchases,type PurchaseFinanceRow} from '../../services/purchaseFinanceModel';

export function PurchaseFinancePanel({rows,from='',to=''}:{rows:PurchaseFinanceRow[]|null|undefined;from?:string;to?:string}){
 const selected=rows?.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to));
 const totals=selected&&summarizePurchases(selected);
 return <section aria-label="Inventory purchase accounting">
  <h2>Inventory purchases (automatic)</h2>
  <p>Posted purchase receipts update this section automatically. Inventory is an asset until consumed. Do not enter the same purchase again as a manual expense.</p>
  <p>Paid purchases reduce consolidated funds. Credit amounts are payables created at receipt, not outstanding supplier balances.</p>
  {rows===undefined?<p>Loading purchase accounting…</p>:rows===null||!totals?<p role="alert">Purchase accounting unavailable. Refresh to retry.</p>:<>
   <div className="fin-cards">
    <div><small>Purchase total</small><strong>{formatINR(totals.totalPaise)}</strong><small>{totals.count} posted receipts</small></div>
    <div><small>Paid for inventory</small><strong>{formatINR(totals.paidPaise)}</strong><small>Including deposits · Cash {formatINR(totals.cashPaise)} · Bank/UPI {formatINR(totals.bankPaise)}</small></div>
    {!!totals.depositPaise&&<div><small>Refundable deposits</small><strong>{formatINR(totals.depositPaise)}</strong></div>}
    <div><small>Credit at purchase</small><strong>{formatINR(totals.payablePaise)}</strong></div>
   </div>
   {totals.unclassifiedPaise>0&&<p role="alert">Review payment classification: {formatINR(totals.unclassifiedPaise)}</p>}
   {!selected?.length?<p>No posted purchases for this period.</p>:<ul className="fin-list">{selected.map(r=><li key={r.id}><span>{r.date} · {r.supplier} · {r.reference} · {r.method}{!!r.depositPaise&&<> · plus {formatINR(r.depositPaise)} refundable deposit</>}</span><strong>{formatINR(r.totalPaise)}</strong></li>)}</ul>}
  </>}
 </section>;
}
