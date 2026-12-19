import React, { useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import type { CartLineInput } from '../../engines/posEngine';
import type { Language, PaymentSplit } from '../../types/domain';
import { formatINR, normalizeIndianPhone } from '../../utils/formatters';
import { buildTender, cartSummary, DENOMINATIONS, lineKey, unitPrice, type PayMethod } from './logic';
import type { Copy } from './text';

export type PaymentRequest = { splits: PaymentSplit[]; phone: string | null; changePaise: number };

export const PaymentScreen: React.FC<{
  transactionId?:string; initialMethod?:PayMethod; initialReceived?:string;
  lines: CartLineInput[];
  language: Language;
  t: Copy;
  busy: boolean;
  error: string;
  heldCount: number;
  onQty: (line: CartLineInput, qty: number) => void;
  onOrderType: (type: 'DINE_IN' | 'TAKEAWAY') => void;
  onBack: () => void;
  onHold: () => void;
  onRetrieve: () => void;
  onPay: (request: PaymentRequest) => void;
}> = ({ transactionId,initialMethod,initialReceived,lines, language, t, busy, error, heldCount, onQty, onOrderType, onBack, onHold, onRetrieve, onPay }) => {
  const [method, setMethod] = useState<PayMethod>(initialMethod??'CASH');
  const [received, setReceived] = useState(initialReceived??'');
  const [splitCash, setSplitCash] = useState('');
  const desktop=Boolean((window as any).paanagamTerminal);
  const [reference,setReference]=useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const { count, totalPaise } = cartSummary(lines);
  const receivedPaise = received === '' ? null : Math.round(Number(received) * 100);
  const splitCashPaise = Math.round((Number(splitCash) || 0) * 100);
  const tender = buildTender(method, totalPaise, receivedPaise, splitCashPaise);
  const phoneCheck = normalizeIndianPhone(phone);
  const willSend = phoneCheck.valid && consent;
  const methods: [PayMethod, string][] = [['CASH', t.cash], ['UPI', t.upi]];
  if (!desktop&&import.meta.env.VITE_EXPRESS_CASHIER_CARD !== 'false') methods.push(['CARD', t.card]);
  if (import.meta.env.VITE_EXPRESS_CASHIER_SPLIT !== 'false') methods.push(['SPLIT', t.split]);
  const [bankStage,setBankStage]=useState(false);
  const bank=method==='UPI'||method==='SPLIT';
  const complete=()=>{
    if(busy||tender.error||desktop&&bank&&!reference.trim())return;
    onPay({splits:desktop&&bank?tender.splits.map(p=>p.method==='UPI'?{...p,reference:reference.trim()}:p):tender.splits,
      phone:willSend?phoneCheck.e164:null,changePaise:tender.changePaise});
  };
  React.useEffect(()=>{
    if(!desktop)return;
    function key(e:KeyboardEvent){
      if(e.ctrlKey||e.altKey||e.metaKey||document.querySelector('.tools,[role="dialog"]'))return;
      if(e.key==='Escape'){e.preventDefault();if(!busy)onBack();return}
      if((e.target as HTMLElement)?.matches('input,textarea,select'))return;
      const k=/^Numpad[0-9]$/.test(e.code)?e.code.slice(-1):e.code==='NumpadDecimal'?'.':e.key;
      if(!/^[0-9.]$/.test(k)&&!['Enter','Backspace','-'].includes(k))return;
      e.preventDefault();
      if(busy||e.repeat)return;
      if(k==='Enter'){
        if(method==='SPLIT'&&!bankStage){if(!tender.error)setBankStage(true);return}
        complete();return;
      }
      const isRef=method==='UPI'||method==='SPLIT'&&bankStage;
      const current=isRef?reference:method==='SPLIT'?splitCash:received;
      const next=k==='-'||k==='Backspace'?current.slice(0,-1):current+k;
      if(isRef){if(/^\d{0,80}$/.test(next))setReference(next)}
      else if(/^\d{0,7}(\.\d{0,2})?$/.test(next))(method==='SPLIT'?setSplitCash:setReceived)(next);
    }
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  });
  const allTakeaway = lines.every((l) => l.orderType === 'TAKEAWAY');
  const allDineIn = lines.every((l) => (l.orderType || 'DINE_IN') === 'DINE_IN');

  return (
    <>
      <main className="xc-pay">
        <section className="xc-order">
          <div className="xc-chips">
            <button type="button" disabled={busy} aria-pressed={allDineIn} onClick={() => onOrderType('DINE_IN')}>{t.dineIn}</button>
            <button type="button" disabled={busy} aria-pressed={allTakeaway} onClick={() => onOrderType('TAKEAWAY')}>{t.takeaway}</button>
          </div>
          <ul>
            {lines.map((l) => {
              const name = language === 'ta' && l.product.tamilName ? l.product.tamilName : l.product.name;
              const variant = [l.sizeVariant && l.sizeVariant !== 'REGULAR' ? l.sizeVariant : '', ...l.selectedModifiers.map((m) => m.name)].filter(Boolean).join(', ');
              return (
                <li key={lineKey(l)}>
                  <span className="xc-lname">{name}{variant && <small>{variant}</small>}<small>{formatINR(unitPrice(l))}</small></span>
                  <button type="button" aria-label={`- ${name}`} disabled={busy || l.qty <= 1} onClick={() => onQty(l, l.qty - 1)}><Minus /></button>
                  <b>{l.qty}</b>
                  <button type="button" aria-label={`+ ${name}`} disabled={busy} onClick={() => onQty(l, l.qty + 1)}><Plus /></button>
                  <b className="xc-lsum">{formatINR(unitPrice(l) * l.qty)}</b>
                  <button type="button" aria-label={`${t.remove} ${name}`} disabled={busy} onClick={() => onQty(l, 0)}><Trash2 /></button>
                </li>
              );
            })}
          </ul>
          <p className="xc-payable"><span>{count} {t.items} · {t.payable}</span><b>{formatINR(totalPaise)}</b></p>
        </section>

        <section className="xc-tender">
          <div className="xc-methods">
            {methods.map(([m, label]) => (
              <button type="button" key={m} aria-pressed={method === m} onClick={() => {setMethod(m);setBankStage(false);setReference('')}}>{label}</button>
            ))}
          </div>
          {method === 'CASH' && (
            <>
              <label>{t.cashReceived}
                <input inputMode="decimal" placeholder={String(totalPaise / 100)} value={received} onChange={(e) => setReceived(e.target.value.replace(/[^\d.]/g, ''))} />
              </label>
              <div className="xc-denoms">
                <button type="button" onClick={() => setReceived(String(totalPaise / 100))}>{t.exact}</button>
                {DENOMINATIONS.map((d) => (
                  <button type="button" key={d} onClick={() => setReceived(String((Number(received) || 0) + d))}>+₹{d}</button>
                ))}
                <button type="button" onClick={() => setReceived('')}>{t.clear}</button>
              </div>
              <p className="xc-change"><span>{t.change}</span><b>{formatINR(Math.max(0, tender.changePaise))}</b></p>
              {tender.error === 'SHORT' && <p className="xc-error">{t.short}</p>}
            </>
          )}
          {method === 'SPLIT' && (
            <>
              <label>{t.splitCash}<input inputMode="decimal" value={splitCash} onChange={(e) => setSplitCash(e.target.value.replace(/[^\d.]/g, ''))} /></label>
              <p className="xc-change"><span>{t.upiPart}</span><b>{formatINR(Math.max(0, totalPaise - splitCashPaise))}</b></p>
              {tender.error === 'SPLIT' && <p className="xc-note">{t.splitError}</p>}
            </>
          )}
          {desktop&&bank&&<label>Bank reference (server verification required) · {transactionId}<input value={reference} maxLength={80} onChange={e=>setReference(e.target.value)}/></label>}
          {(method === 'UPI' || method === 'SPLIT') && <p className="xc-note">{t.confirmUpi}</p>}
          <label>{t.phone}<input inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
          <label className="xc-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{t.consent}</label>
          {phone && !willSend && <p className="xc-note">{t.noSend}</p>}
          {error && <p className="xc-error" role="alert">{error}</p>}
        </section>
      </main>

      <footer className="xc-footer xc-payfooter">
        <button type="button" className="xc-outline" disabled={busy} onClick={onBack}>{t.backMenu}</button>
        <button type="button" className="xc-outline" disabled={busy} onClick={onBack}>{t.editOrder}</button>
        <button type="button" className="xc-outline" disabled={busy} onClick={onHold}>{t.hold}</button>
        <button type="button" className="xc-outline" disabled={busy} onClick={onRetrieve}>{t.retrieve} ({heldCount})</button>
        <button type="button" className="xc-pay-btn" disabled={busy || !!tender.error} onClick={complete}>
          {busy ? t.processing : t.complete}
        </button>
      </footer>
    </>
  );
};
