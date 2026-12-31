// Read-only finance projection of committed purchase receipts. Never reposts inventory or cash.
export type PurchaseFinanceRow = {
  id:string; date:string; supplier:string; reference:string; totalPaise:number;
  cashPaise:number; bankPaise:number; payablePaise:number; unclassifiedPaise:number;
  method:string; depositPaise?:number;
};
type ReceiptSource = {
  id:string; invoiceDate:string; invoiceNumber?:string; totalPaise:number;
  refundableDepositPaise?:number; payment?:string; journal?:{referenceId?:string; lines?:{accountCode:string; debitPaise:number; creditPaise:number}[]};
};
export function projectPurchaseFinance(r:ReceiptSource,supplier:string):PurchaseFinanceRow {
  const money=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
  if(!money(r.totalPaise)||r.totalPaise===0)throw Error('Invalid posted purchase total');
  let depositPaise=0,cashPaise=0,bankPaise=0,payablePaise=0,unclassifiedPaise=r.totalPaise;
  const lines=r.journal?.lines;
  if(r.journal?.referenceId===r.id&&Array.isArray(lines)&&lines.every(l=>money(l.debitPaise)&&money(l.creditPaise))){
    const debit=lines.reduce((n,l)=>n+l.debitPaise,0);
    const credit=lines.reduce((n,l)=>n+l.creditPaise,0);
    const inventory=lines.filter(l=>l.accountCode==='1200').reduce((n,l)=>n+l.debitPaise,0);
    const deposit=lines.filter(l=>l.accountCode==='1300').reduce((n,l)=>n+l.debitPaise,0);
    const validSplit=deposit===(r.refundableDepositPaise??0)&&inventory>0&&
      inventory+deposit===r.totalPaise&&(!deposit||lines.every(l=>!l.creditPaise||['1010','1030'].includes(l.accountCode)));
    if(debit===r.totalPaise&&credit===r.totalPaise&&validSplit){
      depositPaise=deposit;
      const sum=(account:string)=>lines.filter(l=>l.accountCode===account).reduce((n,l)=>n+l.creditPaise,0);
      cashPaise=sum('1010');bankPaise=sum('1030');payablePaise=sum('2200');
      unclassifiedPaise=r.totalPaise-cashPaise-bankPaise-payablePaise;
    }
  }
  const method=unclassifiedPaise?'Review journal':cashPaise===r.totalPaise?'Cash':
    bankPaise===r.totalPaise?(r.payment==='UPI'?'UPI':r.payment==='BANK'?'Bank':'Bank / UPI'):
    payablePaise===r.totalPaise?'Credit':'Mixed';
  return {id:r.id,date:r.invoiceDate,supplier,reference:r.invoiceNumber||'No supplier invoice',totalPaise:r.totalPaise-depositPaise,depositPaise,
    cashPaise,bankPaise,payablePaise,unclassifiedPaise,method};
}
export function summarizePurchases(rows:PurchaseFinanceRow[],from='',to=''){
  const seen=new Set<string>();
  return rows.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to)).reduce((a,r)=>{
    if(seen.has(r.id))return a;
    seen.add(r.id);
    return {count:a.count+1,totalPaise:a.totalPaise+r.totalPaise,depositPaise:a.depositPaise+(r.depositPaise??0),paidPaise:a.paidPaise+r.cashPaise+r.bankPaise-(r.depositPaise??0),
      cashPaise:a.cashPaise+r.cashPaise,bankPaise:a.bankPaise+r.bankPaise,
      payablePaise:a.payablePaise+r.payablePaise,unclassifiedPaise:a.unclassifiedPaise+r.unclassifiedPaise};
  },{count:0,depositPaise:0,totalPaise:0,paidPaise:0,cashPaise:0,bankPaise:0,payablePaise:0,unclassifiedPaise:0});
}
