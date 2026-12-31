import {deviceGrant} from '../../supabase-runtime/device-entry.mjs';
import {googleSession} from '../../supabase-runtime/google-owner-authorization.mjs';
// Server-side owner finance commands for the isolated Supabase runtime. AAL2 or the explicit broker-verified Google owner route.
// The runtime role has no table access: every call is an HMAC-signed, short-lived invocation of
// pos.finance_command_v1, which re-checks active OWNER membership inside the database.
import { createHmac } from 'node:crypto';
import { FinanceInputError, enrichFinanceRows, isUuid, parseEntryInput, summarize } from './ownerFinanceModel';

const branchId = 'branch_valayapatty';
type Access = { ok: boolean; role: string; userId: string; aal: string; organizationId: string; outletId: string };
type Query = (sql: string, args: string[]) => Promise<{ rows: { result: any }[] }>;
export const FINANCE_OPS = ['list', 'audit', 'attachment', 'create', 'reverse', 'createDrawerCapital', 'createDrawerExpense'] as const;
type Op = (typeof FINANCE_OPS)[number];
const SAFE_CODES = ['DUPLICATE_ENTRY', 'DUPLICATE_INVOICE', 'ALREADY_REVERSED', 'ENTRY_NOT_FOUND', 'LEDGER_TOO_LARGE', 'ATTACHMENT_NOT_FOUND', 'INVALID_DRAWER_CAPITAL', 'DRAWER_SHIFT_NOT_OPEN', 'DRAWER_LEDGER_MISMATCH', 'IDEMPOTENCY_CONFLICT'];

export class FinanceError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
}

export function canUseFinance(a: Access | undefined): boolean {
  return !!a && a.ok === true && a.role === 'OWNER' && a.aal === 'aal2' && a.organizationId === 'paanagam' && a.outletId === branchId;
}

export function buildPayload(op: Op, input: any): string {
  if (op === 'list' || op === 'audit') return JSON.stringify({ op });
  if (op === 'attachment') {
    if (!isUuid(input?.entryId)) throw new FinanceInputError('INVALID_ENTRY');
    return JSON.stringify({ op, entryId: input.entryId.toLowerCase() });
  }
  if (op === 'reverse') {
    const reason = typeof input?.reason === 'string' ? input.reason.replace(/\s+/g, ' ').trim() : '';
    if (!isUuid(input?.entryId) || !isUuid(input?.idempotencyKey) || reason.length < 5 || reason.length > 300) throw new FinanceInputError('INVALID_REVERSAL');
    return JSON.stringify({ op, entryId: input.entryId.toLowerCase(), idempotencyKey: input.idempotencyKey.toLowerCase(), reason });
  }
  const entry = parseEntryInput(input);
  if (op === 'createDrawerExpense') {
    if (!isUuid(input?.drawerShiftId) || entry.entryType !== 'DAILY' || entry.paymentMethod !== 'CASH')
      throw new FinanceInputError('INVALID_DRAWER_EXPENSE');
    return JSON.stringify({ op, entry: { ...entry, drawerShiftId: input.drawerShiftId.toLowerCase() } });
  }
  if (op === 'createDrawerCapital') {
    if (!isUuid(input?.drawerShiftId) || !['OWNER_CAPITAL','ADDITIONAL_CAPITAL'].includes(entry.entryType) ||
      entry.paymentMethod !== 'CASH' || !entry.invoiceRef || !entry.description || entry.confirmDuplicate)
      throw new FinanceInputError('INVALID_DRAWER_CAPITAL');
    return JSON.stringify({ op, entry: { ...entry, drawerShiftId: input.drawerShiftId.toLowerCase() } });
  }
  if (input?.drawerShiftId != null) throw new FinanceInputError('INVALID_DRAWER_CAPITAL');
  return JSON.stringify({ op: 'create', entry });
}

function allowed(a:Access,op:unknown){
 return canUseFinance(a)||(op==='list'&&!!googleSession(a));
}

export async function financeCommand(query: Query, a: Access, op: unknown, input?: unknown,ownerRoute=false) {
  const phone=!!deviceGrant(a)&&op==='create'&&['DAILY','OWNER_CAPITAL','ADDITIONAL_CAPITAL'].includes((input as any)?.entryType)&&(input as any)?.confirmDuplicate===false;
  const verified=phone||(ownerRoute&&!!googleSession(a));
  if ((!verified&&!allowed(a,op)) || typeof op !== 'string' || !(FINANCE_OPS as readonly string[]).includes(op)) throw new FinanceError('FORBIDDEN', 403);
  if (op === 'createDrawerCapital' && process.env.POS_DRAWER_CAPITAL_ENABLED !== '1') throw new FinanceError('DRAWER_CAPITAL_DISABLED', 503);
  const payload = buildPayload(op as Op, input);
  const key = process.env.POS_OWNER_BROKER_KEY_HEX;
  if (!key || !/^[a-f0-9]{64}$/.test(key)) throw new FinanceError('UNAVAILABLE', 503);
  const deadline = Math.floor(Date.now() / 1000) + 20;
  const proof = createHmac('sha256', Buffer.from(key, 'hex'))
    .update(['finance-v1', 'pos', 'paanagam', branchId, a.userId, deadline, payload].join(':')).digest('hex');
  try {
    const { rows } = await query("select pos.finance_command_v1($1,$2,$3,decode($4,'hex')) as result", [a.userId, String(deadline), payload, proof]);
    const result = rows[0]?.result;
    if (op === 'list' && result && Array.isArray(result.rows)) {
      let waDrafts: unknown = null;
      if (a.role === 'OWNER' && a.organizationId === 'paanagam' && a.outletId === branchId && !deviceGrant(a)) {
        const sig=createHmac('sha256', Buffer.from(key,'hex')).update(['wa-expenses-v1','pos','paanagam',branchId,a.userId,deadline].join(':')).digest('hex');
        try {
          const drafts=await query("select pos.wa_expense_drafts_v1($1,$2,decode($3,'hex')) as result",[a.userId,String(deadline),sig]);
          if(Array.isArray(drafts.rows[0]?.result)) waDrafts=drafts.rows[0].result;
        } catch { /* Keep ordinary ledger access independent of the optional inbox. */ }
      }
      return { ...result, waDrafts, rows: enrichFinanceRows(result.rows), summary: summarize(result.rows) };
    }
    return result;
  } catch (e: any) {
    const code = SAFE_CODES.find(c => typeof e?.message === 'string' && e.message.includes(c));
    if (code) throw new FinanceError(code, 409);
    if (e?.code === '42883' || e?.code === '3F000' || e?.code === '42P01') throw new FinanceError('NOT_INSTALLED', 503);
    throw new FinanceError('UNAVAILABLE', 503);
  }
}

/** HTTP-level handler, kept separate from Express so it can be unit tested. */
export async function handleFinanceRequest(runtime: { authorize: (r: any) => Promise<any>; query: Query; scope: object }, authorization: string | undefined, body: any) {
  try {
    const a = await runtime.authorize({ authorization, ...runtime.scope });
    if (!allowed(a,body?.op)) return { status: 403, body: { ok: false } };
    const result = await financeCommand(runtime.query, a, body?.op, body?.input);
    return { status: 200, body: { ok: true, result } };
  } catch (e: any) {
    if (e instanceof FinanceError) return { status: e.status, body: { ok: false, code: e.code } };
    if (e instanceof FinanceInputError) return { status: 422, body: { ok: false, code: e.code } };
    return { status: 503, body: { ok: false, code: 'UNAVAILABLE' } };
  }
}
