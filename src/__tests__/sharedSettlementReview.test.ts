import {describe,it,expect} from 'vitest';
import {planDrawerAttribution,validateDrawerAttributions,drawerReview} from '../engines/sharedSettlementReview';
import type {LedgerRefund} from '../engines/sharedLedgerReport';
import type {Shift} from '../types/domain';
const shift:Shift={id:'paying',branchId:'b',cashierUid:'c',cashierName:'Cashier',deviceId:'test',status:'OPEN',openingCashPaise:1000,openingPettyCashPaise:0,openedAt:'2026-12-10T01:00:00Z'};
const refund:LedgerRefund={id:'r',saleId:'older-sale',branchId:'b',actorUid:'refund-manager',createdAt:'2026-12-10T02:00:00Z',netPaise:100,taxPaise:5,totalPaise:105,cogsPaise:20,settlements:[{method:'CASH',amountPaise:100},{method:'UPI',amountPaise:5}]};
const actor={uid:'independent',branchId:'b',role:'OWNER' as const,name:'Owner'},now='2026-12-10T03:00:00Z';
describe('Refund drawer attribution',()=>{
 it('attributes only the actual cash tender to a separate paying shift, without authorizing closure',()=>{
 const row=planDrawerAttribution(actor,refund,shift,'fixture',now);
 validateDrawerAttributions('b',[refund],[shift],[row]);
 expect(drawerReview(shift,[],[refund],[row])).toEqual({attributedCashRefundPaise:100,unattributedEligibleCashRefundPaise:0,drawerSubtotalPaise:900,finalSettlementAllowed:false});
 expect(drawerReview(shift,[],[refund],[]).unattributedEligibleCashRefundPaise).toBe(100);
 expect(()=>validateDrawerAttributions('b',[refund],[shift],[row,row])).toThrow();
 expect(()=>validateDrawerAttributions('b',[refund],[shift],[{...row,cashPaise:105}])).toThrow();
 });
 it('rejects stored attribution before the refund and contradictory shift lifecycle dates',()=>{
 const row=planDrawerAttribution(actor,refund,shift,'fixture',now);
 expect(()=>validateDrawerAttributions('b',[refund],[shift],[{...row,reviewedAt:shift.openedAt}])).toThrow();
 expect(()=>validateDrawerAttributions('b',[refund],[shift],[{...row,evidenceRef:'x'.repeat(101)}])).toThrow();
 expect(()=>planDrawerAttribution(actor,refund,{...shift,closedAt:now},'fixture',now)).toThrow();
 expect(()=>planDrawerAttribution(actor,refund,{...shift,status:'CLOSED',closedAt:shift.openedAt},'fixture',now)).toThrow();
 expect(()=>drawerReview({...shift,openingCashPaise:NaN},[],[],[])).toThrow();
 expect(()=>drawerReview({...shift,openingCashPaise:-1},[],[],[])).toThrow();
 });
 it('rejects cross-outlet, self review and a shift outside the payout time window',()=>{
 expect(()=>planDrawerAttribution({...actor,uid:'refund-manager'},refund,shift,'fixture',now)).toThrow();
 expect(()=>planDrawerAttribution({...actor,uid:'c'},refund,shift,'fixture',now)).toThrow();
 expect(()=>planDrawerAttribution(actor,refund,{...shift,branchId:'other'},'fixture',now)).toThrow();
 expect(()=>planDrawerAttribution(actor,refund,{...shift,openedAt:now},'fixture',now)).toThrow();
 });
});
