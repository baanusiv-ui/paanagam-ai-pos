export const POS_TAMIL_RECEIPT_TEMPLATE='paanagam_pos_receipt_utility_v1';
export const POS_TAMIL_RECEIPT_TEMPLATE_ID='1406993444798874';
export const POS_TAMIL_RECEIPT_HEADER='பானகம் கஃபே - ரசீது';
export const POS_TAMIL_RECEIPT_BODY='உங்கள் பானகம் கஃபே கொள்முதல் ரசீது.\nரசீது எண்: {{1}}\nதேதி: {{2}}\nமொத்தத் தொகை: ₹{{3}}\nகட்டண முறை: {{4}}\nகட்டண நிலை: {{5}}\nஇந்தச் செய்தி உங்கள் கொள்முதல் தொடர்பான ரசீது விவரங்களுக்காக மட்டுமே அனுப்பப்படுகிறது.';
export type TamilReceiptFields=[string,string,string,string,string];
const methods:Record<string,string>={CASH:'ரொக்கம்',UPI:'யுபிஐ (UPI)',CARD:'அட்டை',ONLINE:'இணையவழி',SPLIT:'பல கட்டண முறைகள்',CREDIT:'கடன்'};
const statuses:Record<string,string>={PAID:'செலுத்தப்பட்டது',PARTIAL:'பகுதி செலுத்தப்பட்டது',CREDIT:'கடன்'};
export function committedTamilReceiptFields(sale:Record<string,unknown>|undefined,ack:Record<string,unknown>|undefined,branch:string,billId:string,recipient:string):TamilReceiptFields|null{
 if(!sale||!ack||ack.saleId!==billId||sale.id!==billId||sale.txId!==billId||sale.branchId!==branch||sale.offlinePendingSync===true||sale.kdsStatus==='CANCELLED'||sale.refundedAt||sale.sharedRefundSummary||sale.cancellationReason)return null;
 const consent=sale.receiptConsent as {purpose?:unknown;capturedAt?:unknown;capturedByUid?:unknown}|undefined;
 if(!consent||consent.purpose!=='POS_RECEIPT'||consent.capturedAt!==sale.createdAt||typeof consent.capturedByUid!=='string'||consent.capturedByUid!==sale.cashierUid||consent.capturedByUid!==ack.actorUid)return null;
 if(typeof sale.customerPhone!=='string'||!/^\+91[6-9]\d{9}$/.test(recipient))return null;
 const phone=sale.customerPhone.replace(/[\s()+-]/g,'');
 if(!/^(?:91)?[6-9]\d{9}$/.test(phone)||phone.slice(-10)!==recipient.slice(-10))return null;
 if(typeof sale.billNumber!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(sale.billNumber)||typeof sale.totalPaise!=='number'||!Number.isSafeInteger(sale.totalPaise)||sale.totalPaise<0||typeof sale.createdAt!=='string')return null;
 const date=new Date(sale.createdAt);
 if(!Number.isFinite(date.getTime())||typeof sale.paymentMethod!=='string'||typeof sale.paymentStatus!=='string'||!Object.prototype.hasOwnProperty.call(methods,sale.paymentMethod)||!Object.prototype.hasOwnProperty.call(statuses,sale.paymentStatus))return null;
 const formatted=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',year:'numeric'}).format(date).replaceAll('/','-');
 return [sale.billNumber,formatted,(sale.totalPaise/100).toFixed(2),methods[sale.paymentMethod],statuses[sale.paymentStatus]];
}
export function validTamilReceiptFields(v:unknown):v is TamilReceiptFields{
 return Array.isArray(v)&&v.length===5&&v.every(x=>typeof x==='string'&&x.length>0&&x.length<=100&&!/[\r\n\t]/.test(x))&&/^[A-Za-z0-9_-]{1,100}$/.test(v[0])&&/^\d{2}-\d{2}-\d{4}$/.test(v[1])&&/^\d+\.\d{2}$/.test(v[2])&&Object.values(methods).includes(v[3])&&Object.values(statuses).includes(v[4]);
}
export function isExactApprovedTamilTemplate(value:unknown):boolean{
 if(!value||typeof value!=='object')return false;
 const t=value as {id?:string;name?:string;language?:string;category?:string;status?:string;components?:{type?:string;format?:string;text?:string}[]};
 return t.id===POS_TAMIL_RECEIPT_TEMPLATE_ID&&t.name===POS_TAMIL_RECEIPT_TEMPLATE&&t.language==='ta'&&t.category==='UTILITY'&&t.status==='APPROVED'&&Array.isArray(t.components)&&t.components.length===2&&t.components.some(c=>c?.type==='HEADER'&&c.format==='TEXT'&&c.text===POS_TAMIL_RECEIPT_HEADER)&&t.components.some(c=>c?.type==='BODY'&&c.text===POS_TAMIL_RECEIPT_BODY);
}

/** Same identity for text and template; caller cannot mint another receipt key. */
export function canonicalPosReceiptKey(branch:string,billId:string,phone:string):string|null{
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(branch)||branch==='ALL'||!/^[A-Za-z0-9_-]{1,128}$/.test(billId)||!/^\+91[6-9]\d{9}$/.test(phone))return null;
 const key=branch+':'+billId+':'+phone+':pos_receipt';
 return key.length<=256?key:null;
}
export function renderTamilReceiptSummary(fields:TamilReceiptFields):string{
 return POS_TAMIL_RECEIPT_HEADER+'\n\n'+POS_TAMIL_RECEIPT_BODY.replace(/\{\{([1-5])\}\}/g,(_,n)=>fields[Number(n)-1]);
}
