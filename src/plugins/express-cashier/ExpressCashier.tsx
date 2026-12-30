import {OpeningCatalogue} from './OpeningCatalogue';
import {Receiving} from './Receiving';
import {MenuDisplaySettings} from './MenuDisplaySettings';
import {billingCategory,displayedProducts} from '../../services/menuDisplay';
import {resolveProductPhoto} from '../../services/approvedProductPhoto';
import {PrinterSettings} from './PrinterSettings';
import {BillHistory} from './BillHistory';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LogOut, Maximize } from 'lucide-react';
import logo from '../../assets/images/paanagam_brand_logo_1795600408911.jpg';
import type { CartLineInput } from '../../engines/posEngine';
import { useBusinessOS } from './candidateContext';
import type { HeldBill, Product, Sale } from '../../types/domain';
import { formatINR } from '../../utils/formatters';
import { effectiveBranch, visibleHeldBills } from '../../utils/navigation';
import { printThermalReceipt } from '../../utils/printReceipt';
import { Dialog, QuantityDialog, RetrieveDialog } from './dialogs';
import { canRetrieveExpressBill, cartSummary, effectiveOrderType, isSellable, paginate, restoreLines, setLineQty, setOrderType, toSavedLines } from './logic';
import { PaymentScreen, type PaymentRequest } from './PaymentScreen';
import { CloseShiftDialog, OpenShiftPanel } from './ShiftDialogs';
import { COPY } from './text';
import {useCashierDisplay} from './useCashierDisplay';
import {sendPrint} from './pbx1';
import { createNumpadState, handleNumpadKey, normalizeNumpadKey } from './numpadEngine';
import './express.css';

function playNumpadBeep(ok: boolean): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = ok ? 880 : 220;
    osc.connect(ctx.destination);
    osc.onended=()=>void ctx.close();
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.06 : 0.14));
  } catch {
    // Ignore audio errors in headless environments
  }
}

const newTxId = () => `tx_${crypto.randomUUID()}`;
type Receipt = { sale: Sale; changePaise: number; whatsapp: 'none' | 'waPending' | 'waQueued' | 'waSent' | 'waDisabled' | 'waFailed' };

// Android font metrics vary. Reflow only names that exceed the space above the
// price. Keep the full label in the DOM and never scale the touch target.
function TileName({name}: {name: string}) {
  const ref = useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const label = ref.current!;
    const tile = label.parentElement!;
    const meta = label.nextElementSibling!;
    const fit = () => {
      if (!tile.clientHeight) return;
      const css = getComputedStyle(tile);
      const available = tile.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)
        - parseFloat(css.rowGap) - meta.getBoundingClientRect().height;
      label.style.removeProperty('font-size');
      label.style.removeProperty('width');
      label.style.removeProperty('transform');
      if (available <= 0) return;
      const height = () => label.getBoundingClientRect().height;
      if (height() <= available) return;
      const size = parseFloat(getComputedStyle(label).fontSize);
      for (let px = Math.floor(size); px >= 10 && height() > available; px--) {
        label.style.fontSize = px + 'px';
      }
      // On very short screens, fit one more word on a line before reducing height.
      for (const scale of [0.94, 0.88, 0.8]) {
        if (height() <= available) break;
        label.style.width = (100 / scale) + '%';
        label.style.transform = 'scaleX(' + scale + ')';
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(tile);
    observer.observe(meta);
    return () => observer.disconnect();
  }, [name]);
  return <span ref={ref} className="xc-tname">{name}</span>;
}

export const ExpressCashier: React.FC<{cashOnly?:boolean;openExpenses?:()=>void;back?:()=>void}> = ({openExpenses,back,cashOnly=false}) => {
  const os = useBusinessOS();
  const { sessionUser, language, products, activeShift, branches, heldBills, selectedBranchId, isOnline, offlineOutbox } = os;
  const t = COPY[language];
  const user = sessionUser!;
  const branchId = effectiveBranch(user.role, user.branchId, selectedBranchId);
  const shiftOpen = activeShift?.status === 'OPEN' && activeShift.branchId === branchId;
  const held = visibleHeldBills(heldBills, user.role, user.branchId, selectedBranchId, user.uid);
  const cartKey = `paanagam_express_cart_v1:${user.uid}:${branchId}`;

  const [lines, setLines] = useState<CartLineInput[]>([]);
  const [restored, setRestored] = useState(false);
  const txId = useRef(newTxId());
  const [screen, setScreen] = useState<'menu' | 'pay'>('menu');
  const [category, setCategory] = useState('ALL');
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Product | null>(null);
  const [retrieving, setRetrieving] = useState(false);
  const [toolsOpen,showTools]=useState(false);
  const [stockOpen,showStock]=useState(false);
  const [catalogue,manage]=useState(false);
  const [menuSettings,showMenuSettings]=useState(false);
  const [printerOpen,showPrinter]=useState(false);
  const [historyOpen,history]=useState(false);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const swipeStart = useRef<number | null>(null);

  // Keep the unpaid cart across refresh and logout on this device.
  useEffect(() => {
    if (restored || !products.length) return;
    try {
      const saved = JSON.parse(localStorage.getItem(cartKey) || 'null');
      const back = saved && restoreLines(saved.lines, products);
      if (back) {
        setLines(back);
        txId.current = saved.txId || newTxId();
      }
    } catch {
      // Ignore a damaged cart.
    }
    setRestored(true);
  }, [restored, products, cartKey]);

  const saveCart = (next: CartLineInput[]) => {
    try {
      if (next.length) localStorage.setItem(cartKey, JSON.stringify({ txId: txId.current, lines: toSavedLines(next) }));
      else localStorage.removeItem(cartKey);
    } catch {
      // Cart stays in memory.
    }
  };
  const updateLines = (next: CartLineInput[]) => {
    setLines(next);
    saveCart(next);
    setError('');
    if (!next.length) setScreen('menu');
  };

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 2500);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    if (!receipt || receipt.whatsapp === 'waPending') return;
    const timer = window.setTimeout(() => setReceipt(null), 2500);
    return () => window.clearTimeout(timer);
  }, [receipt]);

  const displayProducts=useMemo(()=>displayedProducts(products,os.menuDisplay),[products,os.menuDisplay]);
  const categories=useMemo(()=>['ALL',...Array.from(new Set(displayProducts.map(p=>billingCategory(p,os.menuDisplay))))],[displayProducts,os.menuDisplay]);
  useEffect(()=>{if(!categories.includes(category)){setCategory('ALL');setPage(0);}},[categories,category]);
  const filtered=useMemo(()=>displayProducts.filter(p=>category==='ALL'||billingCategory(p,os.menuDisplay)===category),[displayProducts,category,os.menuDisplay]);
  // Keep the shared catalogue order and visibility, but never inherit a phone layout on Windows.
  const {rows=4,columns=6}=(window as any).paanagamTerminal?{}:os.menuDisplay??{};
  const capacity=rows*columns;
  const { pages, current, slots } = paginate(filtered, page, capacity);
  const summary = cartSummary(lines);
  const nameOf = (p: Product) => (language === 'ta' && p.tamilName ? p.tamilName : p.name);
  const imageOf = (p: Product) =>
    resolveProductPhoto(p.id,p.imageUrl,()=>os.resolveRecipeImage({ productId: p.id, recipeId: p.recipeId, sku: p.sku, category: p.category, title: p.name }).url);

  const desktop=Boolean((window as any).paanagamTerminal);
  const [paymentMode,choosePayment]=useState<'CASH'|'UPI'|'SPLIT'>('CASH');
  const [amount,chooseAmount]=useState('');
  const [entry,showEntry]=useState('');
  const codes=useMemo(()=>{
    const result=new Map<string,Product>();
    const taken=new Set<string>();
    for(const p of products){
      const code=desktop?(p as Product&{terminalCode?:string}).terminalCode:[p.sku,p.id].find(v=>/^[0-8][0-9]$/.test(v));
      if(!code)continue;
      if(taken.has(code))result.delete(code);else result.set(code,p);
      taken.add(code);
    }
    return result;
  },[products,desktop]);
  const numpadStateRef = useRef(createNumpadState());
  useEffect(() => {
    if (!shiftOpen || busy || screen!=='menu'||picked||retrieving||toolsOpen||stockOpen||catalogue||menuSettings||printerOpen||historyOpen||closing) {
      numpadStateRef.current=createNumpadState();showEntry('');return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if(desktop&&window.innerWidth<=window.innerHeight)return;
      if(e.ctrlKey||e.metaKey||e.altKey||document.querySelector('.tools,[role="dialog"]')||!normalizeNumpadKey(e.key,e.code))return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      if(e.repeat||inFlight.current)return;
      const { state, action } = handleNumpadKey(numpadStateRef.current, e.key, e.code, Date.now());
      numpadStateRef.current = state;
      showEntry(state.mode==='MENU'?state.buffer:state.mode.replaceAll('_',' ')+' '+state.buffer+' · Enter to confirm');
      if (action.type === 'NONE') return;
      e.preventDefault();
      if (action.type === 'PRODUCT_CODE') {
        const prod=codes.get(action.code);
        if(!prod||!displayProducts.includes(prod)||!isSellable(prod)){
          playNumpadBeep(false);setError('Unavailable or unassigned code '+action.code);return;
        }
        const orderType=lines.length&&lines.every(l=>l.orderType==='TAKEAWAY')?'TAKEAWAY':'DINE_IN';
        const cur=lines.find(l=>l.product.id===prod.id&&(l.orderType||'DINE_IN')===orderType&&!l.selectedModifiers.length&&(!l.sizeVariant||l.sizeVariant==='REGULAR'))?.qty??0;
        updateLines(setLineQty(lines,{product:prod,qty:cur+1,selectedModifiers:[],orderType,sizeVariant:'REGULAR'},cur+1));
        playNumpadBeep(true);
      } else if (action.type === 'ADD_ITEM' && lines.length) {
        const last = lines[lines.length - 1];
        updateLines(setLineQty(lines, last, last.qty + 1));
        playNumpadBeep(true);
      } else if (action.type === 'REMOVE_ITEM' && lines.length) {
        const last = lines[lines.length - 1];
        updateLines(setLineQty(lines, last, Math.max(0, last.qty - 1)));
        playNumpadBeep(true);
      } else if (action.type === 'SET_QTY' && lines.length) {
        const last = lines[lines.length - 1];
        updateLines(setLineQty(lines, last, action.qty));
        playNumpadBeep(true);
      } else if (action.type === 'HOLD') {
        void hold();
        playNumpadBeep(lines.length > 0);
      } else if (action.type === 'RETRIEVE') {
        if(held.length===1&&!lines.length)void retrieve(held[0]);else setRetrieving(true);
        playNumpadBeep(held.length>0);
      } else if (action.type==='SET_AMOUNT_PAISE'&&lines.length){
        chooseAmount((action.paise/100).toFixed(2));choosePayment('CASH');setScreen('pay');
      } else if (action.type === 'PAYMENT' || action.type === 'PAY_CASH' || action.type === 'PAY_UPI' || action.type === 'PAY_SPLIT') {
        if(cashOnly&&['PAY_UPI','PAY_SPLIT'].includes(action.type))return;
        choosePayment(action.type==='PAY_UPI'?'UPI':action.type==='PAY_SPLIT'?'SPLIT':'CASH');
        chooseAmount('');
        if (lines.length) setScreen('pay');
        playNumpadBeep(lines.length > 0);
      } else if (action.type === 'REPRINT') {
        const last=receipt?.sale??[...os.sales].filter(s=>s.shiftId===activeShift?.id&&s.paymentStatus==='PAID').sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
        if(!last||!os.printer){setError('No confirmed bill to reprint');return}
        void sendPrint(os.printer,last,true).then(setMessage).catch(()=>setError('Check printer and paper before retrying.'));
        playNumpadBeep(true);
      } else if (action.type === 'CONFIRM_CANCEL') {
        updateLines([]);
        setScreen('menu');
        playNumpadBeep(true);
      } else if (action.type === 'CONFIRM_CLOSE_SHIFT') {
        setClosing(true);
        playNumpadBeep(true);
      } else if (action.type === 'INVALID_CODE') {
        setError(`Invalid code ${action.code}`);
        playNumpadBeep(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shiftOpen,busy,screen,picked,retrieving,toolsOpen,stockOpen,catalogue,menuSettings,printerOpen,historyOpen,closing,codes,displayProducts,lines,receipt,language,os,held]);

  const hold = async () => {
    if (!shiftOpen || inFlight.current || !lines.length) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const saved = await os.holdPosCart({ label: 'Express', orderType: effectiveOrderType(lines), discountPercent: 0, lines });
      if (!saved) return setError(t.holdFailed);
      updateLines([]);
      txId.current = newTxId();
      setMessage(t.heldSaved);
    } catch {
      setError(t.holdFailed);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };

  const retrieve = async (bill: HeldBill) => {
    if (!shiftOpen || inFlight.current) return;
    if (lines.length) return setError(t.cartBusy);
    if (!canRetrieveExpressBill(bill)) return setError(language === 'ta' ? 'தள்ளுபடி உள்ள பில்லை வழக்கமான பில்லிங் திரையில் திறக்கவும்.' : 'Discounted held bills require an approved billing workflow. The held bill has not been consumed.');
    const back = restoreLines(bill.lines, products);
    if (!back) return setError(t.heldChanged);
    inFlight.current = true;
    setBusy(true);
    try {
      if (!await os.resumeHeldBill(bill.id)) return setError(t.heldGone);
      txId.current = newTxId();
      updateLines(back);
      setRetrieving(false);
      setClosing(false);
    } catch {
      setError(t.heldGone);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const pay = async ({ splits, phone, changePaise }: PaymentRequest) => {
    if (!shiftOpen || inFlight.current || !lines.length) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const res = await os.completePosSale({ lines, orderType: effectiveOrderType(lines), discountPercent: 0, splits, phone, txId: txId.current });
      if (!res.ok || !res.sale) return setError(res.error || t.billError);
      const sale = res.sale;
      saveCart([]);
      setLines([]);
      txId.current = newTxId();
      setScreen('menu');
      setPage(0);
      setReceipt({ sale, changePaise, whatsapp: phone ? 'waPending' : 'none' });
      if (phone) {
        // Deliberately not awaited: delivery must never hold up the next guest.
        const done = (whatsapp: Receipt['whatsapp']) =>
          setReceipt((r) => (r && r.sale.id === sale.id ? { ...r, whatsapp } : r));
        os.sendWhatsAppReceipt({ sale, phoneInput: phone, consentGiven: true, format: 'TEXT', language })
          .then((r) => {
            const status = r.item?.status;
            done(!r.ok || status === 'FAILED' ? 'waFailed'
              : status === 'DISABLED' ? 'waDisabled'
              : status === 'SENT' || status === 'DELIVERED' || status === 'READ' ? 'waSent' : 'waQueued');
          })
          .catch(() => done('waFailed'));
      }
      if (!desktop&&os.receiptPrinterConfig.autoPrintOnSale) printThermalReceipt(sale, os.receiptPrinterConfig, language);
    } catch {
      setError(t.billError);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const toggleFullscreen = useCashierDisplay(user.role === 'CASHIER');
  const queued = offlineOutbox.filter((e) => e.status === 'QUEUED').length;

  return (
    <div className="xc-root xc-register" lang={language} aria-busy={busy} inert={busy && screen === 'menu'}>

      <header className="xc-header">
        <img src={logo} alt="Paanagam Café" />
        {back&&<button disabled={busy} onClick={back}>Dashboard</button>}
        <b className="xc-name">{user.name}</b>
        <span className={isOnline ? 'xc-status ok' : 'xc-status bad'}>{desktop?'SQLite':isOnline ? t.online : t.offline}</span>
        <span className={shiftOpen ? 'xc-status ok' : 'xc-status bad'}>{shiftOpen ? t.shiftOpen : t.shiftClosed}</span>
        {isOnline && queued > 0 && <button type="button" onClick={() => void os.syncOfflineOutboxNow()}>{t.sync} ({queued})</button>}
        <span className="xc-grow" />
        <button type="button" disabled={busy} onClick={()=>showTools(true)}>{language==='ta'?'அமைப்புகள்':'Tools'}</button>
        {shiftOpen&&(os.recordRefund||os.printer)&&<button type="button" disabled={busy} onClick={()=>history(true)}>{language==='ta'?'பில்கள்':'Bills'}</button>}
        <button type="button" aria-label={t.logout} title={t.logout} disabled={busy} onClick={() => { if (!inFlight.current) void os.logout(); }}><LogOut /></button>
      </header>

      <p className="xc-landscape-hint" role="status">{language==='ta'?'விற்பனைக்கு சாதனத்தைப் பக்கவாட்டில் திருப்பவும்.':'Turn your device to landscape for billing.'}</p>
      {!shiftOpen ? (
        <OpenShiftPanel t={t} pettyFloatPaise={branches.find((b) => b.id === branchId)?.pettyCashFloatPaise ?? 0} onOpen={os.openNewShift} />
      ) : screen === 'menu' ? (
        <>
          <nav className="xc-tabs">
            <div>
              {categories.map((c) => (
                <button type="button" key={c} aria-pressed={category === c} onClick={() => { setCategory(c); setPage(0); }}>{c === 'ALL' ? t.all : c}</button>
              ))}
            </div>
            {pages > 1 && (
              <span className="xc-pager">
                <button type="button" aria-label="previous page" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft /></button>
                <b>{current + 1}/{pages}</b>
                <button type="button" aria-label="next page" disabled={current === pages - 1} onClick={() => setPage(current + 1)}><ChevronRight /></button>
              </span>
            )}
          </nav>
          {entry&&<output className="xc-banner">{entry}</output>}
          {error && <p className="xc-error xc-banner" role="alert">{error}</p>}
          <main
            className="xc-grid"
            style={{gridTemplateColumns:'repeat('+columns+',minmax(0,1fr))',overflowY:'auto',gridTemplateRows:'repeat('+rows+',minmax('+(rows>4||columns>6?'76px':'0')+',1fr))'}}
            onTouchStart={(e) => { swipeStart.current = e.touches[0].clientX; }}
            onTouchEnd={(e) => {
              if (swipeStart.current === null) return;
              const dx = e.changedTouches[0].clientX - swipeStart.current;
              swipeStart.current = null;
              if (Math.abs(dx) > 60) setPage(Math.min(pages - 1, Math.max(0, current + (dx < 0 ? 1 : -1))));
            }}
          >
            {Array.from({ length: capacity }, (_, i) => {
              const p = slots[i];
              if (!p) return <div key={`empty-${i}`} className="xc-slot" aria-hidden="true">{!displayProducts.length && i === 0 ? t.noProducts : ''}</div>;
              const qty = lines.filter((l) => l.product.id === p.id).reduce((s, l) => s + l.qty, 0);
              return (
                <button type="button" key={p.id} className={qty ? 'xc-tile selected' : 'xc-tile'} disabled={!isSellable(p)} onClick={() => setPicked(p)}>
                  <TileName name={((desktop&&[...codes].find(([,v])=>v.id===p.id)?.[0])||'')+' '+nameOf(p)} />
                  <span className="xc-tile-meta"><span className="xc-price">{isSellable(p) ? formatINR(p.pricePaise) : t.unavailable}</span>
                  {qty > 0 && <span className="xc-badge">{qty}</span>}</span>
                </button>
              );
            })}
          </main>
          <footer className="xc-footer">
            <span className="xc-count-items"><b>{summary.count}</b> {t.items}</span>
            <span className="xc-total">{formatINR(summary.totalPaise)}</span>
            <button type="button" className="xc-outline" disabled={!lines.length} onClick={hold}>{t.hold}</button>
            <button type="button" className="xc-outline" onClick={() => { setError(''); setRetrieving(true); }}>{t.retrieve} ({held.length})</button>
        <button type="button" disabled={busy || !shiftOpen} onClick={() => { if (!inFlight.current) setClosing(true); }}>{t.closeShift}</button>
            <button type="button" className="xc-pay-btn" disabled={!lines.length} onClick={() => { setError(''); choosePayment('CASH');chooseAmount('');setScreen('pay'); }}>{t.payBill}</button>
          </footer>
        </>
      ) : (
        <PaymentScreen cashOnly={cashOnly} transactionId={txId.current} initialMethod={paymentMode} initialReceived={amount}
          lines={lines}
          language={language}
          t={t}
          busy={busy}
          error={error}
          heldCount={held.length}
          onQty={(line, qty) => { if (!inFlight.current) updateLines(setLineQty(lines, line, qty)); }}
          onOrderType={(orderType) => { if (!inFlight.current) updateLines(setOrderType(lines, orderType)); }}
          onBack={() => setScreen('menu')}
          onHold={hold}
          onRetrieve={() => { setError(''); setRetrieving(true); }}
          onPay={pay}
        />
      )}

      {picked && (
        <QuantityDialog
          product={picked}
          image={imageOf(picked)}
          name={nameOf(picked)}
          lines={lines}
          orderType={lines.length && lines.every((l) => l.orderType === 'TAKEAWAY') ? 'TAKEAWAY' : 'DINE_IN'}
          t={t}
          onClose={() => setPicked(null)}
          onConfirm={(line, qty) => { updateLines(setLineQty(lines, line, qty)); setPicked(null); }}
        />
      )}
      {toolsOpen&&<Dialog label="Register tools"><h2>{language==='ta'?'அமைப்புகள்':'Register tools'}</h2><div className="xc-actions">
        <button type="button" onClick={() => os.setLanguage(language === 'en' ? 'ta' : 'en')}>{language === 'en' ? 'தமிழ்' : 'English'}</button>
        <button type="button" aria-label={t.fullscreen} title={t.fullscreen} data-fullscreen-toggle onClick={toggleFullscreen}><Maximize /></button>
        {user.role==='OWNER'&&os.manageCatalogue&&<button type="button" disabled={busy||!isOnline||lines.length>0} onClick={()=>{showTools(false);manage(true);}}>{language==='ta'?'நிர்வாகம்':'Manage'}</button>}
        {user.role==='OWNER'&&os.saveMenuDisplay&&os.menuDisplay&&<button type="button" disabled={busy||!isOnline||lines.length>0} onClick={()=>{showTools(false);showMenuSettings(true);}}>{language==='ta'?'மெனு காட்சி':'Menu Display'}</button>}
        {os.stock&&<button type="button" disabled={busy} onClick={()=>{showTools(false);showStock(true);}}>{language==='ta'?'சரக்கு':'Stock'}</button>}
        {os.savePrinter&&os.printer&&<button type="button" disabled={busy} onClick={()=>{showTools(false);showPrinter(true);}}>Printer Settings</button>}
<button type="button" onClick={()=>showTools(false)}>Close</button></div></Dialog>}
      {catalogue&&os.manageCatalogue&&<OpeningCatalogue openInventory={os.inventoryImport?()=>{manage(false);showStock(true)}:undefined} command={os.manageCatalogue} close={()=>manage(false)} openExpenses={user.role==='OWNER'?openExpenses:undefined}/>}
      {menuSettings&&os.menuDisplay&&os.saveMenuDisplay&&<MenuDisplaySettings products={products} display={os.menuDisplay} language={language} save={os.saveMenuDisplay} close={()=>showMenuSettings(false)}/>}
      {stockOpen&&<Receiving close={()=>showStock(false)}/>}
      {printerOpen&&os.printer&&os.savePrinter&&<PrinterSettings current={os.printer} save={os.savePrinter} close={()=>showPrinter(false)}/>}
      {historyOpen&&<BillHistory close={()=>history(false)}/>}
      {closing && shiftOpen && !retrieving && (
        <CloseShiftDialog t={t} shift={activeShift!} heldCount={held.length} cartCount={lines.length} onClose={() => setClosing(false)} onRetrieve={() => setRetrieving(true)} />
      )}
      {retrieving && (
        <RetrieveDialog
          bills={held}
          products={products}
          language={language}
          t={t}
          cartBusy={lines.length > 0}
          onRetrieve={retrieve}
          onDiscard={(bill) => os.deleteHeldBill(bill.id)}
          onClose={() => { if (!inFlight.current) setRetrieving(false); }}
        />
      )}
      {message && <div className="xc-toast" role="status">{message}</div>}
      {receipt && (
        <div className="xc-toast xc-success" role="status">
          <b>{t.paid} · {receipt.sale.billNumber}</b>
          <span>{formatINR(receipt.sale.totalPaise)}</span>
          {receipt.changePaise > 0 && <span>{t.change}: {formatINR(receipt.changePaise)}</span>}
          {receipt.whatsapp !== 'none' && <small>{t[receipt.whatsapp]}</small>}
        </div>
      )}
    </div>
  );
};
