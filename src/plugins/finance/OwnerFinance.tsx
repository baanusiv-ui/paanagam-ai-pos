import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ENTRY_TYPES, EXPENSE_CATEGORIES, MAX_ATTACHMENT_BYTES, PAYMENT_METHODS, TYPE_LABELS, categoryNeedsChoice, filterRows, istToday,
  isReversed, summarize, toCsv, rupees, type AuditRow, type EntryType, type FinanceRow, type Filter, type PaymentMethod,
} from '../../services/ownerFinanceModel';
import { formatINR } from '../../utils/formatters';
import './finance.css';
import {PurchaseFinancePanel} from './PurchaseFinancePanel';
import {UnifiedCashFlowPanel} from './UnifiedCashFlowPanel';
import type {CommercialFinance} from '../../services/unifiedCashFlow';
import type {PurchaseFinanceRow} from '../../services/purchaseFinanceModel';

const MESSAGES: Record<string, string> = {
  DUPLICATE_INVOICE: 'This supplier invoice number is already recorded. Reverse the earlier entry first if it was wrong.',
  DUPLICATE_ENTRY: 'An identical entry already exists.',
  ALREADY_REVERSED: 'This entry was already reversed.',
  INVALID_AMOUNT: 'Enter an amount between ₹0.01 and ₹1,00,00,000.',
  INVALID_DATE: 'Choose a valid date that is not in the future.',
  INVALID_PHONE: 'Enter a valid 10-digit mobile number.',
  INVALID_GSTIN: 'GSTIN format looks wrong. Leave it blank if unknown.',
  INVALID_INVOICE: 'Invoice reference may use letters, numbers, space and . / _ # - only.',
  INVALID_ATTACHMENT: 'Attach a JPEG, PNG, WebP or PDF bill under 1.5 MB.',
  SUPPLIER_AND_DESCRIPTION_REQUIRED: 'Supplier and description are required for expenses.',
  INVESTOR_REQUIRED: 'Enter the investor name.',
  PETTY_CASH_MUST_BE_CASH: 'Petty cash expenses are paid in cash.',
  NOT_INSTALLED: 'The finance database tables are not installed yet. Ask the administrator to apply the finance migration.',
  FORBIDDEN: 'Owner sign-in with authenticator verification is required.',
};
const say = (code?: string) => MESSAGES[code ?? ''] ?? 'Could not complete this request. Check the details and try again.';
const parseRupees = (s: string) => (/^\d{1,7}(\.\d{1,2})?$/.test(s.trim()) ? Math.round(Number(s.trim()) * 100) : NaN);
const label = (c: string) => c.replace(/_/g, ' ').toLowerCase().replace(/^\w/, x => x.toUpperCase());
const monthStart = () => istToday().slice(0, 8) + '01';

const blank = (): Form => ({ entryType: 'DAILY', category: 'RAW_MATERIALS', amount: '', occurredOn: istToday(), paymentMethod: 'CASH', payee: '', supplierPhone: '', supplierGstin: '', invoiceRef: '', description: '' });
interface Form { entryType: EntryType; category: string; amount: string; occurredOn: string; paymentMethod: PaymentMethod; payee: string; supplierPhone: string; supplierGstin: string; invoiceRef: string; description: string }

async function toAttachment(file: File) {
  let blob: Blob = file;
  if (file.type.startsWith('image/') && file.size > 1_000_000 && typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    blob = await new Promise<Blob>((ok, no) => canvas.toBlob(b => (b ? ok(b) : no(new Error('image'))), 'image/jpeg', 0.8));
  }
  if (blob.size > MAX_ATTACHMENT_BYTES) throw Object.assign(Error('big'), { code: 'INVALID_ATTACHMENT' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const mime = blob.type || file.type;
  return { name: file.name.replace(/\.[^.]+$/, '') + (mime === 'image/jpeg' ? '.jpg' : mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.pdf'), mime, base64: btoa(bin) };
}

export function OwnerFinance({ token, logout, openRegister, readOnly=false, admin, drawerShiftId }: { drawerShiftId?:string; admin?:(op:string,input?:unknown)=>Promise<any>; readOnly?:boolean; token: () => Promise<string | null>; logout: () => void; openRegister?: () => void }) {
  const [tab, setTab] = useState<'overview' | 'add' | 'history' | 'report'>('overview');
  const [rows, setRows] = useState<FinanceRow[] | null>(null);
  const [purchases,setPurchases]=useState<PurchaseFinanceRow[]|null>();
  const [commercial,setCommercial]=useState<CommercialFinance|null>();
  const [wa,setWa]=useState<{key:string;day:string;amount:string;method:PaymentMethod;description:string;payee?:string;heading?:string}[]|null>(null);
  const [ledgerLoaded,setLedgerLoaded]=useState(false);
  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [linked, link] = useState('');
  const [form, setForm] = useState<Form>(blank);
  const [file, setFile] = useState<File | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [dupAsk, setDupAsk] = useState(false);
  const [filter, setFilter] = useState<Filter>({ status: 'ALL' });
  const [period, setPeriod] = useState({ from: monthStart(), to: istToday() });
  const [reversing, setReversing] = useState<{ id: string; correct: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const inFlight = useRef(false);

  const api = useCallback(async (op: string, input?: unknown, endpoint='/api/candidate/finance') => {
    if(admin)return admin(op,input);
    const t = await token();
    if (!t) throw Object.assign(Error('session'), { code: 'FORBIDDEN' });
    const r = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify({ op, input }) });
    const body = await r.json().catch(() => ({}));
    if (r.status === 403 && endpoint==='/api/candidate/finance') logout();
    if (!r.ok || !body.ok) throw Object.assign(Error('rejected'), { code: body.code ?? 'UNAVAILABLE' });
    return body.result;
  }, [token, logout,admin]);

  const reload = useCallback(async () => {
    try { const ledger=await api('list'); setRows(ledger.rows); setWa(ledger.waDrafts?.filter((d:{purchase?:unknown})=>!d.purchase)??null); setLedgerLoaded(true); setMessage(''); } catch (e: any) { setWa(null); setLedgerLoaded(false); setMessage(say(e.code)); setRows(current => current ?? []); }
  }, [api]);
  const reloadPurchases=useCallback(async()=>{
    try{const result=await api('stock',undefined,'/api/candidate/cashier');setPurchases(Array.isArray(result.purchaseFinance)?result.purchaseFinance:null);setCommercial(result.commercialFinance??null);}
    catch{setPurchases(null);setCommercial(null);}
  },[api]);
  useEffect(() => { void reload(); void reloadPurchases(); }, [reload,reloadPurchases]);

  const all = rows ?? [];
  const funds = useMemo(() => summarize(all), [all]);
  const shown = useMemo(() => filterRows(all, filter).sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.seq - a.seq), [all, filter]);
  const reversed = useMemo(() => isReversed(all), [all]);
  const periodRows = useMemo(() => filterRows(all, { from: period.from, to: period.to }), [all, period]);
  const periodSummary = useMemo(() => summarize(periodRows), [periodRows]);
  const seqOf = useMemo(() => new Map(all.map(r => [r.id, r.seq])), [all]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => {
    const next = { ...f, [k]: v };
    if (k === 'entryType') {
      if (v === 'PETTY_CASH') next.paymentMethod = 'CASH';
      if (!categoryNeedsChoice(v as EntryType)) next.category = '';
      else if (!next.category) next.category = 'RAW_MATERIALS';
    }
    return next;
  });

  async function save(confirmDuplicate = false) {
    if (busy || inFlight.current) return;
    const amountPaise = parseRupees(form.amount);
    if (!Number.isFinite(amountPaise) || amountPaise < 1) { setMessage(say('INVALID_AMOUNT')); return; }
    inFlight.current = true; setBusy(true); setMessage('');
    try {
      const attachment = file ? await toAttachment(file) : undefined;
      await api(linked ? 'createDrawerExpense' : 'create', { ...form, ...(linked ? {drawerShiftId:linked} : {}), amountPaise, idempotencyKey: key, confirmDuplicate, ...(attachment ? { attachment } : {}) });
      link('');
      setForm(f => ({ ...blank(), entryType: f.entryType, category: f.category, paymentMethod: f.paymentMethod, occurredOn: f.occurredOn }));
      setFile(null); setKey(crypto.randomUUID()); setDupAsk(false); setAudit(null);
      await reload(); setTab('history'); setMessage('Saved. Entry added to the ledger.');
    } catch (e: any) {
      if (e.code === 'DUPLICATE_ENTRY') setDupAsk(true); else { setDupAsk(false); setMessage(say(e.code)); }
    } finally { inFlight.current = false; setBusy(false); }
  }

  async function reverse() {
    if (!reversing || busy || reason.trim().length < 5) { setMessage('Enter a reason of at least 5 characters.'); return; }
    const target = all.find(r => r.id === reversing.id)!;
    setBusy(true);
    try {
      await api('reverse', { entryId: reversing.id, idempotencyKey: crypto.randomUUID(), reason: reason.trim() });
      setReversing(null); setReason(''); setAudit(null); await reload();
      if (reversing.correct) {
        link('');
        setForm({ entryType: target.entryType, category: target.category, amount: rupees(target.amountPaise), occurredOn: target.occurredOn, paymentMethod: target.paymentMethod, payee: target.payee, supplierPhone: target.supplierPhone, supplierGstin: target.supplierGstin, invoiceRef: target.invoiceRef, description: target.description });
        setKey(crypto.randomUUID()); setFile(null); setTab('add'); setMessage('Original reversed. Enter the corrected entry and re-attach the bill if needed.');
      } else setMessage('Entry reversed. The original stays visible in history.');
    } catch (e: any) { setMessage(say(e.code)); } finally { setBusy(false); }
  }

  async function openBill(row: FinanceRow) {
    try {
      const f = await api('attachment', { entryId: row.id });
      const bytes = Uint8Array.from(atob(f.base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: f.mime }));
      const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) { setMessage(say(e.code)); }
  }

  function download(list: FinanceRow[], name: string) {
    const url = URL.createObjectURL(new Blob([toCsv(list)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  async function showAudit() { try { setAudit((await api('audit')).rows); } catch (e: any) { setMessage(say(e.code)); } }

  const needsCategory = categoryNeedsChoice(form.entryType);
  const isIn = form.entryType === 'OWNER_CAPITAL' || form.entryType === 'ADDITIONAL_CAPITAL';
  const Money = ({ p, sign }: { p: number; sign?: boolean }) => <span className={p < 0 ? 'neg' : ''}>{sign && p > 0 ? '+' : ''}{formatINR(p)}</span>;

  return <main className="auth fin">
    <header className="fin-head">
      <h1>Investments &amp; Expenses</h1>
      <div className="fin-actions">{openRegister && <button type="button" onClick={openRegister}>{readOnly||admin?'Owner dashboard':'Open register'}</button>}<button type="button" onClick={logout}>Sign out</button></div>
    </header>
    <nav className="fin-tabs" aria-label="Finance sections">
      {([['overview', 'Overview'], ['add', 'Add entry'], ['history', 'History'], ['report', 'Reports']] as const).filter(([id])=>!readOnly||id!=='add').map(([id, text]) =>
        <button key={id} type="button" aria-current={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setTab(id); setMessage(''); }}>{text}</button>)}
    </nav>
    <p role="status" className="fin-msg">{message}</p>
    {rows === null && <p>Loading ledger…</p>}

    {!readOnly && ledgerLoaded && tab==='overview' && <section aria-label="WhatsApp expenses">
      <h3>WhatsApp expenses · •••• 7171</h3>
      <p>For ingredients, open Record purchases → Refresh WhatsApp purchases. Send “Expenses” for headings or “Expenses 90 cash housekeeping” to the café. Review the category, payment and date before saving.</p>
      <button type="button" disabled={busy} onClick={()=>void reload()}>Refresh expenses</button>
      {wa===null?<p>Expense inbox unavailable</p>:!wa.length?<p>No pending drafts in the last 30 days.</p>:wa.map(d=>
        <div key={d.key}><p>{d.day} · ₹{d.amount} · {d.method} · {d.heading && d.heading+' · '}{d.payee && d.payee+' · '}{d.description}</p>
         <button type="button" disabled={busy} onClick={()=>{
          if((form.amount||form.description||form.payee||file)&&!window.confirm('Replace the unsaved entry with this draft?'))return;
          setKey(d.key as ReturnType<typeof crypto.randomUUID>);setFile(null);link('');setDupAsk(false);
          setForm({...blank(),payee:d.payee??'',category:EXPENSE_CATEGORIES.find(h=>{const label=h.toLowerCase().replaceAll('_',' ');const note=(d.heading??d.description).toLowerCase();return note===label||note.startsWith(label+' ');})??'OTHER',amount:d.amount,paymentMethod:d.method,occurredOn:d.day,description:d.description});
          setTab('add');setMessage('WhatsApp draft. Verify category, payee, date and cash source before saving.');
         }}>Review expense</button>
        </div>)}
    </section>}
    {rows !== null && tab === 'overview' && <section>
      <UnifiedCashFlowPanel manual={ledgerLoaded?rows:null} purchases={purchases} commercial={commercial}/>
      <h2>Manual owner-capital ledger</h2>
      <div className="fin-cards">
        <div><small>Total invested</small><strong><Money p={funds.investedPaise} /></strong></div>
        <div><small>Total spent</small><strong><Money p={funds.spentPaise} /></strong></div>
        <div className={funds.overdrawn ? 'warn' : ''}><small>Available funds</small><strong><Money p={funds.availablePaise} /></strong></div>
      </div>
      {funds.overdrawn && <p role="alert" className="fin-warn">Recorded spending is higher than recorded capital. Add missing capital entries.</p>}
      {!all.length && <p className="notice">No transactions yet. Every balance starts at ₹0 and changes only when you enter a real transaction. Sales are not included in these funds.</p>}
      <p>The totals above cover the manual owner-funds ledger; inventory purchases appear separately below.</p>
      <PurchaseFinancePanel rows={purchases}/>
      <button type="button" onClick={()=>{void reload();void reloadPurchases();}}>Refresh finance</button>
      <h2>Manual ledger by payment method</h2>
      <div className="fin-cards">{PAYMENT_METHODS.map(m => <div key={m}><small>{m === 'UPI' ? 'UPI' : label(m)}</small><strong><Money p={funds.byMethod[m].balancePaise} /></strong><small>In {formatINR(funds.byMethod[m].inPaise)} · Out {formatINR(funds.byMethod[m].outPaise)}</small></div>)}</div>
      <h2>Spending by category</h2>
      {funds.byCategory.length ? <ul className="fin-list">{funds.byCategory.map(c => <li key={c.category}><span>{label(c.category)} <small>({c.count})</small></span><strong>{formatINR(c.totalPaise)}</strong></li>)}</ul> : <p>None yet.</p>}
      {!readOnly&&<button type="button" onClick={() => setTab('add')}>Add entry</button>}
    </section>}

    {rows !== null && !readOnly && tab === 'add' && <form onSubmit={e => { e.preventDefault(); void save(false); }}>
      <p>Inventory purchases flow into finance automatically. Do not record them again here.</p>
      <label>Entry type<select value={form.entryType} onChange={e => {link('');set('entryType', e.target.value as EntryType)}}>{ENTRY_TYPES.map(t => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}</select></label>
      {needsCategory && <label>Category<select value={form.category} onChange={e => set('category', e.target.value)}>{EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{label(c)}</option>)}</select></label>}
      <label>Amount (₹)<input required inputMode="decimal" placeholder="0.00" value={form.amount} onChange={e => set('amount', e.target.value)} /></label>
      <label>Date<input required type="date" min="2020-01-01" max={istToday()} value={form.occurredOn} onChange={e => set('occurredOn', e.target.value)} /></label>
      <label>Paid {isIn ? 'into' : 'by'}<select value={form.paymentMethod} onChange={e => {link('');set('paymentMethod', e.target.value as PaymentMethod)}} disabled={form.entryType === 'PETTY_CASH'}>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{m === 'UPI' ? 'UPI' : label(m)}</option>)}</select></label>
      {form.entryType==='DAILY' && form.paymentMethod==='CASH' && admin && (drawerShiftId ?
        <label><input type="checkbox" checked={!!linked} onChange={e=>link(e.target.checked?drawerShiftId:'')}/> Paid from current shift drawer · deduct at close</label>
        : <p>No open shift under this login. This expense will leave the drawer unchanged.</p>)}
      <label>{isIn ? 'Investor name' : 'Supplier / payee'}<input required maxLength={120} value={form.payee} onChange={e => set('payee', e.target.value)} /></label>
      {!isIn && <>
        <label>Description<input required maxLength={300} value={form.description} onChange={e => set('description', e.target.value)} /></label>
        <label>Supplier phone (optional)<input type="tel" maxLength={15} value={form.supplierPhone} onChange={e => set('supplierPhone', e.target.value)} /></label>
        <label>Supplier GSTIN (optional)<input maxLength={15} autoCapitalize="characters" value={form.supplierGstin} onChange={e => set('supplierGstin', e.target.value)} /></label>
        <label>Invoice / bill number (optional)<input maxLength={64} value={form.invoiceRef} onChange={e => set('invoiceRef', e.target.value)} /></label>
      </>}
      {isIn && <label>Note (optional)<input maxLength={300} value={form.description} onChange={e => set('description', e.target.value)} /></label>}
      <label>Bill or receipt (optional photo or PDF, under 1.5 MB)<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
      {dupAsk && <div role="alert" className="fin-warn"><p>{say('DUPLICATE_ENTRY')} Record it again only if this is a genuine second purchase.</p>
        <button type="button" disabled={busy} onClick={() => void save(true)}>Record anyway</button><button type="button" onClick={() => setDupAsk(false)}>Cancel</button></div>}
      <button disabled={busy}>{busy ? 'Saving…' : 'Save entry'}</button>
      <p className="notice">Entries cannot be edited or deleted. A mistake is corrected with an audited reversal.</p>
    </form>}

    {rows !== null && tab === 'history' && <section>
      <div className="fin-filters">
        <label>From<input type="date" value={filter.from ?? ''} onChange={e => setFilter({ ...filter, from: e.target.value })} /></label>
        <label>To<input type="date" value={filter.to ?? ''} onChange={e => setFilter({ ...filter, to: e.target.value })} /></label>
        <label>Type<select value={filter.entryType ?? ''} onChange={e => setFilter({ ...filter, entryType: e.target.value as EntryType | '' })}><option value="">All</option>{ENTRY_TYPES.map(t => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}</select></label>
        <label>Payment<select value={filter.method ?? ''} onChange={e => setFilter({ ...filter, method: e.target.value as PaymentMethod | '' })}><option value="">All</option>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}</select></label>
        <label>Status<select value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value as Filter['status'] })}><option value="ALL">All</option><option value="ACTIVE">Active</option><option value="REVERSED">Reversed</option></select></label>
        <label>Search<input value={filter.text ?? ''} placeholder="Supplier, invoice, note" onChange={e => setFilter({ ...filter, text: e.target.value })} /></label>
        <button type="button" onClick={() => setFilter({ status: 'ALL' })}>Clear filters</button>
      </div>
      {!shown.length && <p>No matching transactions.</p>}
      {shown.some(r=>r.entryType==='DAILY'&&r.kind==='ENTRY'&&!reversed.has(r.id)) &&
        <details open><summary>Daily expenses · active entries</summary>
        <div style={{overflowX:'auto'}}><table style={{width:'100%'}}><thead><tr><th>Date</th><th>Expense</th><th>Paid from</th><th>Amount (₹)</th></tr></thead>
        <tbody>{shown.filter(r=>r.entryType==='DAILY'&&r.kind==='ENTRY'&&!reversed.has(r.id)).map(r=>
          <tr key={r.id}><td>{r.occurredOn}</td><td>{label(r.category)} · {r.description}</td><td>{r.drawerShiftId?'Shift drawer':r.paymentMethod}</td><td>{formatINR(r.amountPaise)}</td></tr>)}</tbody></table></div></details>}
      <ul className="fin-tx">{shown.map(r => {
        const isRev = r.kind === 'REVERSAL', gone = isRev || reversed.has(r.id);
        return <li key={r.id} className={gone ? 'gone' : ''}>
          <div className="fin-tx-top"><span>#{r.seq} · {r.occurredOn}</span><strong>{r.direction === 'IN' ? '+' : '−'}{formatINR(r.amountPaise)}</strong></div>
          <div>{TYPE_LABELS[r.entryType]}{categoryNeedsChoice(r.entryType) ? ' · ' + label(r.category) : ''} · {r.paymentMethod}</div>
          <div>{r.payee}{r.invoiceRef ? ' · Inv ' + r.invoiceRef : ''}</div>
          {r.description && <div className="muted">{r.description}</div>}
          {isRev && <div className="badge">Reversal of #{seqOf.get(r.reversesId ?? '') ?? '?'} — {r.reason}</div>}
          {!isRev && reversed.has(r.id) && <div className="badge">Reversed</div>}
          <div className="fin-row-actions">
            {!readOnly && r.attachmentName && <button type="button" onClick={() => void openBill(r)}>View bill</button>}
            {!readOnly && !gone && <><button type="button" onClick={() => { setReversing({ id: r.id, correct: false }); setReason(''); }}>Reverse</button>
              <button type="button" onClick={() => { setReversing({ id: r.id, correct: true }); setReason(''); }}>Correct</button></>}
          </div>
          {reversing?.id === r.id && <div className="fin-reverse"><label>Reason for {reversing.correct ? 'correction' : 'reversal'}<input autoFocus minLength={5} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button type="button" disabled={busy} onClick={() => void reverse()}>Confirm</button><button type="button" onClick={() => setReversing(null)}>Cancel</button></div>}
        </li>;
      })}</ul>
      {!readOnly&&<details onToggle={e => { if ((e.target as HTMLDetailsElement).open && !audit) void showAudit(); }}><summary>Audit history</summary>
        {audit ? (audit.length ? <ul className="fin-list">{audit.map(a => <li key={a.id}><span>{new Date(a.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · {a.action === 'CREATE' ? 'Created #' + (seqOf.get(a.entryId ?? '') ?? '?') : 'Reversed #' + String(a.detail.reversesSeq ?? '?')}{a.action === 'REVERSE' ? ' — ' + String(a.detail.reason ?? '') : ''}</span><small>{formatINR(Number(a.detail.amountPaise ?? 0))}</small></li>)}</ul> : <p>No activity yet.</p>) : <p>Loading…</p>}
      </details>}
    </section>}

    {rows !== null && tab === 'report' && <section className="fin-report">
      <div className="fin-filters no-print">
        <label>From<input type="date" value={period.from} onChange={e => setPeriod({ ...period, from: e.target.value })} /></label>
        <label>To<input type="date" value={period.to} onChange={e => setPeriod({ ...period, to: e.target.value })} /></label>
        {!readOnly&&<><button type="button" onClick={() => download(periodRows, `paanagam-finance-${period.from}-to-${period.to}.csv`)}>Download CSV</button>
        {!admin&&<button type="button" onClick={() => window.print()}>Print report</button>}</>}
      </div>
      <h2 className="print-only">Paanagam — Investments &amp; Expenses report</h2>
      <p>Period: {period.from || 'start'} to {period.to || 'today'} · Generated {new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</p>
      <div className="fin-cards">
        <div><small>Invested</small><strong>{formatINR(periodSummary.investedPaise)}</strong></div>
        <div><small>Spent</small><strong>{formatINR(periodSummary.spentPaise)}</strong></div>
        <div><small>Net</small><strong><Money p={periodSummary.availablePaise} /></strong></div>
      </div>
      <UnifiedCashFlowPanel manual={ledgerLoaded?rows:null} purchases={purchases} commercial={commercial} from={period.from} to={period.to}/>
      <p>Manual ledger funds (all dates): <strong><Money p={funds.availablePaise} /></strong></p>
      <PurchaseFinancePanel rows={purchases} from={period.from} to={period.to}/>
      <h2>By category</h2>
      {periodSummary.byCategory.length ? <ul className="fin-list">{periodSummary.byCategory.map(c => <li key={c.category}><span>{label(c.category)} <small>({c.count})</small></span><strong>{formatINR(c.totalPaise)}</strong></li>)}</ul> : <p>No spending in this period.</p>}
      <h2>By type</h2>
      {periodSummary.byType.length ? <ul className="fin-list">{periodSummary.byType.map(c => <li key={c.entryType}><span>{TYPE_LABELS[c.entryType]} <small>({c.count})</small></span><strong>{formatINR(c.totalPaise)}</strong></li>)}</ul> : <p>No transactions in this period.</p>}
      <h2>Transactions ({periodRows.length})</h2>
      <ul className="fin-tx">{[...periodRows].sort((a, b) => a.seq - b.seq).map(r => <li key={r.id} className={r.kind === 'REVERSAL' || reversed.has(r.id) ? 'gone' : ''}>
        <div className="fin-tx-top"><span>#{r.seq} · {r.occurredOn} · {TYPE_LABELS[r.entryType]}</span><strong>{r.direction === 'IN' ? '+' : '−'}{formatINR(r.amountPaise)}</strong></div>
        <div>{r.payee}{r.invoiceRef ? ' · Inv ' + r.invoiceRef : ''} · {r.paymentMethod}{r.kind === 'REVERSAL' ? ' · Reversal of #' + (seqOf.get(r.reversesId ?? '') ?? '?') : reversed.has(r.id) ? ' · Reversed' : ''}</div>
      </li>)}</ul>
    </section>}
  </main>;
}
