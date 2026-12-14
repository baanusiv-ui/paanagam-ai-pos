import {describe,it,expect} from 'vitest';
import {canonicalPosReceiptKey,renderTamilReceiptSummary,committedTamilReceiptFields,isExactApprovedTamilTemplate,validTamilReceiptFields,POS_TAMIL_RECEIPT_TEMPLATE,POS_TAMIL_RECEIPT_TEMPLATE_ID,POS_TAMIL_RECEIPT_BODY,POS_TAMIL_RECEIPT_HEADER} from '../services/posTamilReceiptTemplate';
const sale={id:'bill1',txId:'bill1',branchId:'branch1',billNumber:'DEMO-001',customerPhone:'+919999999999',totalPaise:3500,createdAt:'2026-12-13T20:00:00Z',paymentMethod:'CASH',paymentStatus:'PAID',cashierUid:'cashier1',receiptConsent:{purpose:'POS_RECEIPT',capturedAt:'2026-12-13T20:00:00Z',capturedByUid:'cashier1'}};
const ack={saleId:'bill1',actorUid:'cashier1'};
const template={id:POS_TAMIL_RECEIPT_TEMPLATE_ID,name:POS_TAMIL_RECEIPT_TEMPLATE,language:'ta',category:'UTILITY',status:'APPROVED',components:[{type:'HEADER',format:'TEXT',text:POS_TAMIL_RECEIPT_HEADER},{type:'BODY',text:POS_TAMIL_RECEIPT_BODY}]};
describe('committed Tamil receipt template',()=>{
 it('derives exact receipt data and IST date',()=>{
  const fields=committedTamilReceiptFields(sale,ack,'branch1','bill1','+919999999999');
  expect(fields).toEqual(['DEMO-001','14-12-2026','35.00','ரொக்கம்','செலுத்தப்பட்டது']);
  expect(validTamilReceiptFields(fields)).toBe(true);
 });
 it('rejects missing acknowledgement, mismatched recipient, wrong branch, refund, offline or malformed amounts',()=>{
  expect(committedTamilReceiptFields(sale,undefined,'branch1','bill1','+919999999999')).toBeNull();
  expect(committedTamilReceiptFields(sale,ack,'branch1','bill1','+918888888888')).toBeNull();
  for(const patch of [{branchId:'other'},{refundedAt:'2026-12-14'},{offlinePendingSync:true},{totalPaise:35.5},{paymentStatus:'REFUNDED'},{customerPhone:undefined},{receiptConsent:undefined},{receiptConsent:{...sale.receiptConsent,capturedByUid:'other'}}])expect(committedTamilReceiptFields({...sale,...patch},ack,'branch1','bill1','+919999999999')).toBeNull();
 });
 it('requires exact approved utility template identity and body',()=>{
  expect(isExactApprovedTamilTemplate(template)).toBe(true);
  for(const patch of [{status:'PENDING'},{category:'MARKETING'},{language:'en'},{id:'other'},{components:[]}])expect(isExactApprovedTamilTemplate({...template,...patch})).toBe(false);
 });
});

describe('canonical committed receipt identity',()=>{
 it('has one format-independent key and rejects malformed scopes',()=>{
  expect(canonicalPosReceiptKey('branch1','bill1','+919999999999')).toBe('branch1:bill1:+919999999999:pos_receipt');
  expect(canonicalPosReceiptKey('ALL','bill1','+919999999999')).toBeNull();
  expect(canonicalPosReceiptKey('branch1','bad/key','+919999999999')).toBeNull();
  expect(canonicalPosReceiptKey('branch1','bill1','9999999999')).toBeNull();
 });
 it('renders only committed fields and rejects cancelled sales',()=>{
  const fields=committedTamilReceiptFields(sale,ack,'branch1','bill1','+919999999999')!;
  const body=renderTamilReceiptSummary(fields);
  expect(body).toContain('மொத்தத் தொகை: ₹35.00');
  expect(body).not.toContain('{{');
  expect(committedTamilReceiptFields({...sale,kdsStatus:'CANCELLED'},ack,'branch1','bill1','+919999999999')).toBeNull();
 });
});
