import React, { useState } from 'react';
import { useBusinessOS } from './candidateContext';
import type { DenominationCount, Shift } from '../../types/domain';
import { formatINR } from '../../utils/formatters';
import { printText } from '../../utils/printReceipt';
import { Dialog } from './dialogs';
import { EMPTY_COUNT, shiftSummary } from './logic';
import type { Copy } from './text';

const paise = (rupees: string) => Math.max(0, Math.round((Number(rupees) || 0) * 100));

export const OpenShiftPanel: React.FC<{ t: Copy; pettyFloatPaise: number; onOpen: (cash: number, petty: number) => void }> = ({ t, pettyFloatPaise, onOpen }) => {
  const {commercialOpeningAt,firstShiftZero,openingBusy,isOnline,checking,readFailed,recheck}=useBusinessOS();
  const [cash, setCash] = useState('');
  const [petty, setPetty] = useState(String(pettyFloatPaise / 100));
  const reason = !isOnline ? 'Reconnect to check the register.'
    : openingBusy ? 'Confirming your shift. Please wait.'
    : checking ? 'Checking register availability…'
    : readFailed ? 'Register status unknown. Check again before starting.'
    : commercialOpeningAt ? 'Commercial shifts start '+new Date(commercialOpeningAt).toLocaleString('en-IN',{dateStyle:'long',timeStyle:'short',timeZone:'Asia/Kolkata'})+' IST.'
    : !cash.trim() ? 'Enter opening cash. Enter 0 for an empty drawer.'
    : !petty.trim() ? 'Enter petty cash. Enter 0 if empty.'
    : ![cash,petty].every(value=>/^\d{1,7}(\.\d{1,2})?$/.test(value.trim())&&paise(value)<=100000000)
      ? 'Enter ₹0 to ₹10,00,000 with up to two decimal places.'
    : firstShiftZero&&(paise(cash)!==0||paise(petty)!==0) ? 'Check both opening balances with the owner.'
    : '';
  return (
    <form
      className="xc-openshift"
      onSubmit={(e) => {
        e.preventDefault();
        if(reason)return;
        onOpen(paise(cash), paise(petty));
      }}
    >
      <h2>{t.openShift}</h2>
      <p id="shift-reason" role="status">{reason}</p>
      {firstShiftZero&&<p>First shift requires ₹0 opening cash and ₹0 petty cash. Contact the owner if the amounts differ.</p>}
      <label>{t.openingCash}<input autoFocus={Boolean((window as any).paanagamTerminal)} inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} /></label>
      <label>{t.pettyFloat}<input inputMode="decimal" value={petty} onChange={(e) => setPetty(e.target.value)} /></label>
      {recheck&&isOnline&&!openingBusy&&!checking&&(readFailed||commercialOpeningAt)&&<button type="button" onClick={recheck}>Check again</button>}
      <button type="submit" aria-describedby="shift-reason" disabled={Boolean(reason)} className="xc-btn xc-primary">{openingBusy?"Checking shift…":t.start}</button>
    </form>
  );
};

type Count = { denominations: DenominationCount; pettyPaise: number; remarks: string; bills: number };

/**
 * Blind count first, totals second: the existing POS never shows a cashier the expected
 * drawer before counting, so a confirmed count is locked for that shift.
 */
export const CloseShiftDialog: React.FC<{ t: Copy; shift: Shift; heldCount: number; cartCount: number; onClose: () => void; onRetrieve: () => void }> = ({
  t, shift, heldCount, cartCount, onClose, onRetrieve,
}) => {
  const { sales, returnRefunds, pettyCashExpenses, branches, submitBlindShiftClose, logout, sessionUser } = useBusinessOS();
  const storageKey = `paanagam_express_count:${shift.id}`;
  const billCount = sales.filter((s) => s.shiftId === shift.id).length;
  const [count, setCount] = useState<Count | null>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null') as Count | null;
      return saved && saved.bills === billCount ? saved : null;
    } catch {
      return null;
    }
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [petty, setPetty] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const blocked = heldCount > 0 || cartCount > 0;
  const floatPaise = branches.find((b) => b.id === shift.branchId)?.pettyCashFloatPaise ?? 0;

  const confirm = () => {
    const denominations: DenominationCount = { ...EMPTY_COUNT, coinsPaise: paise(notes.coins ?? '') };
    for (const d of [500, 200, 100, 50, 20, 10] as const) denominations[d] = Math.floor(Number(notes[d]) || 0);
    const next = { denominations, pettyPaise: paise(petty), remarks, bills: billCount };
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // The count still applies to this session.
    }
    setCount(next);
  };

  const summary = count && shiftSummary({
    shift, sales, refunds: returnRefunds, pettyExpenses: pettyCashExpenses,
    pettyFloatPaise: floatPaise, denominations: count.denominations, countedPettyCashPaise: count.pettyPaise,
  });
  const rows: [string, string][] = summary ? [
    [t.opening, formatINR(summary.openingPaise)],
    [t.bills, String(summary.bills)],
    [t.gross, formatINR(summary.grossPaise)],
    [t.net, formatINR(summary.netPaise)],
    [t.cashIn, formatINR(summary.cashPaise)],
    [t.upiIn, formatINR(summary.upiPaise)],
    [t.cardIn, formatINR(summary.cardPaise)],
    [t.refunds, formatINR(summary.refundsPaise)],
    [t.cancellations, formatINR(summary.cancellationsPaise)],
    [t.pending, String(heldCount)],
    [t.expected, formatINR(summary.expectedCashPaise)],
    [t.actual, formatINR(summary.actualCashPaise)],
    [t.difference, formatINR(summary.differencePaise)],
  ] : [];

  const print = () =>
    printText(
      [
        'Paanagam Cafe - Shift Summary',
        `${shift.cashierName} | ${shift.id}`,
        `${new Date(shift.openedAt).toLocaleString('en-IN')} - ${new Date().toLocaleString('en-IN')}`,
        '--------------------------------',
        ...rows.map(([k, v]) => `${k}: ${v}`),
        count?.remarks ? `${t.remarks}: ${count.remarks}` : '',
      ].filter(Boolean).join('\n'),
      80,
    );

  const finish = async () => {
    if (!count || blocked) return;
    const res = await submitBlindShiftClose({ denominations: count.denominations, countedPettyCashPaise: count.pettyPaise, remarks: count.remarks });
    if (!res.ok) return setError(res.error || t.closeFailed);
    await logout();
  };

  return (
    <Dialog label={t.closeShift} wide>
      <h2>{t.closeShift} · {sessionUser?.name}</h2>
      {blocked && (
        <p className="xc-error" role="alert">
          {t.clearFirst} {heldCount > 0 && <button type="button" className="xc-btn" onClick={onRetrieve}>{t.retrieve} ({heldCount})</button>}
        </p>
      )}
      {!summary ? (
        <>
          <p className="xc-note">{t.countHint}</p>
          <div className="xc-count" onKeyDown={e=>{
            if(!(window as any).paanagamTerminal||e.key!=='Enter'||e.repeat)return;
            e.preventDefault();
            const fields=Array.from(e.currentTarget.querySelectorAll<HTMLInputElement>('input:not([readonly])'));
            const index=fields.indexOf(e.target as HTMLInputElement);
            if(index<0||!fields[index].value.trim())return;
            if(index===fields.length-1){if(!blocked)confirm()}else fields[index+1].focus();
          }}>
            <label>{t.opening}<input readOnly value={formatINR(shift.openingCashPaise)} /></label>
            {[500, 200, 100, 50, 20, 10].map((d) => (
              <label key={d}>₹{d} {t.notes}
                <input autoFocus={d===500&&Boolean((window as any).paanagamTerminal)} inputMode="numeric" value={notes[d] ?? ''} onChange={(e) => setNotes({ ...notes, [d]: e.target.value.replace(/\D/g, '') })} />
              </label>
            ))}
            <label>{t.coins}<input inputMode="decimal" value={notes.coins ?? ''} onChange={(e) => setNotes({ ...notes, coins: e.target.value })} /></label>
            <label>{t.pettyCounted}<input inputMode="decimal" value={petty} onChange={(e) => setPetty(e.target.value)} /></label>
          </div>
          <label className="xc-remarks">{t.remarks}<input value={remarks} maxLength={300} onChange={(e) => setRemarks(e.target.value)} /></label>
          <div className="xc-actions">
            <button type="button" className="xc-btn" onClick={onClose}>{t.back}</button>
            <button type="button" className="xc-btn xc-primary" disabled={blocked} onClick={confirm}>{t.confirmCount}</button>
          </div>
        </>
      ) : (
        <>
          <dl className="xc-summary">
            {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {error && <p className="xc-error" role="alert">{error}</p>}
          <div className="xc-actions">
            <button type="button" className="xc-btn" onClick={onClose}>{t.back}</button>
            <button type="button" className="xc-btn" onClick={print}>{t.print}</button>
            <button type="button" className="xc-btn xc-primary" disabled={blocked} autoFocus={Boolean((window as any).paanagamTerminal)} onClick={finish}>{t.closeLogout}</button>
          </div>
        </>
      )}
    </Dialog>
  );
};
