import type { BankTransaction } from '../types/domain';
export function suggestBankReconciliationMatches(
  bankTx: BankTransaction,
  candidateRecords: { id: string; reference: string; amountPaise: number; date: string }[]
): { recordId: string; confidence: number; reason: string }[] {
  const suggestions: { recordId: string; confidence: number; reason: string }[] = [];
  const absBank = Math.abs(bankTx.amountPaise);
  for (const rec of candidateRecords) {
    let score = 0;
    const reasons: string[] = [];
    if (bankTx.utr && rec.reference && bankTx.utr.includes(rec.reference)) {
      score += 55;
      reasons.push('UTR/Ref match');
    }
    if (Math.abs(rec.amountPaise - absBank) === 0) {
      score += 35;
      reasons.push('Exact amount');
    } else if (Math.abs(rec.amountPaise - absBank) <= 200) {
      score += 15;
      reasons.push('Near amount (gateway fee delta)');
    }
    if (rec.date === bankTx.date) {
      score += 10;
      reasons.push('Same date');
    }
    if (score >= 45) {
      suggestions.push({
        recordId: rec.id,
        confidence: Math.min(99, score),
        reason: reasons.join(' + '),
      });
    }
  }
  return suggestions.sort((a, b) => b.confidence - a.confidence);
}
