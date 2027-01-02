import type { Sale } from '../types/domain';
import { istDateKey } from './navigation';

export const nextStage = { NEW: 'PREPARING', PREPARING: 'READY', READY: 'SERVED' } as const;
export type Stage = keyof typeof nextStage;

export function isTicket(s: Sale): s is Sale & { kdsStatus: Stage } {
  return s.paymentStatus === 'PAID' && Object.hasOwn(nextStage, s.kdsStatus);
}

export function kitchenQueue(records: Sale[], day: string, station: string) {
  return records.filter(isTicket)
    .filter(s => istDateKey(s.createdAt) === day && (station === 'ALL' || s.items.some(i => i.department === station)))
    .sort((a,b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function advanceTicket(s: Sale, expected: Stage): Sale {
  return isTicket(s) && s.kdsStatus === expected ? { ...s, kdsStatus: nextStage[expected] } : s;
}
