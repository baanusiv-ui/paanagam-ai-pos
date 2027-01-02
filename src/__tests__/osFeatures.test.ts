import { it, expect } from 'vitest';
import type { Customer, LoyaltyPointsRuleConfig, Product } from '../types/domain';
import { parseVoiceOrder } from '../utils/voiceBilling';
import { calculateElectricityBillPaise } from '../engines/osTariff';
import { redeemablePaise } from '../engines/osRewards';
import { rehearsalNavigable } from '../utils/navigation';

const tea={id:'tea',sku:'HOT1',name:'Ginger Tea',tamilName:'இஞ்சி டீ',available:true} as Product;
const coffee={id:'coffee',sku:'HOT2',name:'Filter Coffee',tamilName:'காபி',available:true} as Product;
it.each(['two ginger tea','rendu ginger tea','இரண்டு இஞ்சி டீ','ginger tea 2'])('recognizes %s',words=>{
  expect(parseVoiceOrder(words,[tea]).items).toEqual([{product:tea,quantity:2}]);
});
it('maps multiple items and payment hints without charging',()=>{
  const order=parseVoiceOrder('two ginger tea and one filter coffee cash parcel',[tea,coffee]);
  expect(order.items.map(i=>i.quantity)).toEqual([2,1]);
  expect(order.paymentMethod).toBe('cash');
  expect(order.channel).toBe('takeaway');
});
it('does not select unavailable or resale products',()=>{
  expect(parseVoiceOrder('ginger tea',[{...tea,available:false},{...tea,productType:'RESALE'}]).items).toEqual([]);
});
it('rounds down to whole points, respects balances and opt outs',()=>{
  const rule={enabled:true,redemptionRatePaisePerPoint:100} as LoyaltyPointsRuleConfig;
  const member={loyaltyPoints:30} as Customer;
  expect(redeemablePaise(10999,member,rule)).toBe(2100);
  expect(redeemablePaise(20000,member,rule)).toBe(3000);
  expect(redeemablePaise(10999,{...member,optedOut:true},rule)).toBe(0);
  expect(redeemablePaise(10999,member,{...rule,enabled:false})).toBe(0);
});
it('estimates marginal usage across all OS slabs',()=>{
  expect(calculateElectricityBillPaise(501)).toBe(65000+340000+975);
});
it('keeps management out of shared transaction rehearsal',()=>{
  expect(rehearsalNavigable('OWNER','branch_management')).toBe(false);
});

import { suggestBankReconciliationMatches } from '../engines/osBank';
import type { BankTransaction } from '../types/domain';
it('ranks reference and amount matches ahead of date-only candidates',()=>{
  const tx={date:'2026-12-31',amountPaise:50000,utr:'REF-01'} as BankTransaction;
  const row={date:tx.date,amountPaise:50000,reference:'REF-01',id:'one'};
  expect(suggestBankReconciliationMatches(tx,[{...row,id:'two',reference:'OTHER'},row,{...row,id:'three',amountPaise:100,reference:'NA'}]).map(m=>m.recordId)).toEqual(['one','two']);
});
