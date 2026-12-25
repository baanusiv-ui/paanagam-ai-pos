import {it,expect} from 'vitest';
import {validPurchaseAmendmentRequest} from '../services/purchaseAmendmentReview';
it('allows only bounded receipt, amount and reason for owner review, never posting or evidence fields',()=>{
 const input={receiptId:'direct_abc',expectedTotalPaise:50000,correctedTotalPaise:2500,reason:'Water can correction'};
 expect(validPurchaseAmendmentRequest(input)).toBe(true);
 for(const extra of [{confirm:true},{branchId:'other'},{journal:{}},{correctedTotalPaise:1.1},{correctedTotalPaise:50000},{receiptId:'../other'},{reason:' '},{correctedTotalPaise:0}])
  expect(validPurchaseAmendmentRequest({...input,...extra})).toBe(false);
});
