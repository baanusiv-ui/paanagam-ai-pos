// Pure amendment planner: persistence must be atomic and owner-authorized.
export function planPurchasePriceAmendment(input: {
  initialQty: number; remainingQty: number; originalInvoiceTotalPaise: number;
  remainingInvoiceValuePaise: number; correctedTotalPaise: number;
}) {
  const {initialQty, remainingQty, originalInvoiceTotalPaise, remainingInvoiceValuePaise, correctedTotalPaise} = input;
  if (!Number.isFinite(initialQty) || initialQty <= 0 || !Number.isFinite(remainingQty) ||
      remainingQty < 0 || remainingQty > initialQty ||
      ![originalInvoiceTotalPaise, remainingInvoiceValuePaise, correctedTotalPaise].every(Number.isSafeInteger) ||
      originalInvoiceTotalPaise <= 0 || correctedTotalPaise <= 0 ||
      remainingInvoiceValuePaise < 0 || remainingInvoiceValuePaise > originalInvoiceTotalPaise)
    throw new Error('Invalid purchase amendment values');
  const correctedRemainingPaise = Math.round(correctedTotalPaise * (remainingQty / initialQty));
  const purchaseDeltaPaise = correctedTotalPaise - originalInvoiceTotalPaise;
  const inventoryDeltaPaise = correctedRemainingPaise - remainingInvoiceValuePaise;
  const consumedCostDeltaPaise = purchaseDeltaPaise - inventoryDeltaPaise;
  return {initialQty, remainingQty, correctedTotalPaise, correctedRemainingPaise,
    unitCostPaise: correctedTotalPaise / initialQty,
    purchaseDeltaPaise, inventoryDeltaPaise, consumedCostDeltaPaise};
}
