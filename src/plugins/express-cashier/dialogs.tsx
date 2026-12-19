import React, { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { CartLineInput } from '../../engines/posEngine';
import type { HeldBill, Language, Product, ProductSizeVariant } from '../../types/domain';
import { formatINR } from '../../utils/formatters';
import { clampQty, heldSummary, holdRef, lineKey, unitPrice } from './logic';
import type { Copy } from './text';

export const Dialog: React.FC<{ label: string; wide?: boolean; children: React.ReactNode }> = ({ label, wide, children }) => (
  <div className="xc-scrim">
    <div role="dialog" aria-modal="true" aria-label={label} className={wide ? 'xc-dialog xc-wide' : 'xc-dialog'}>
      {children}
    </div>
  </div>
);

export const QuantityDialog: React.FC<{
  product: Product;
  image: string;
  name: string;
  lines: CartLineInput[];
  orderType: 'DINE_IN' | 'TAKEAWAY';
  t: Copy;
  onConfirm: (line: CartLineInput, qty: number) => void;
  onClose: () => void;
}> = ({ product, image, name, lines, orderType, t, onConfirm, onClose }) => {
  const first = lines.find((l) => l.product.id === product.id);
  const [size, setSize] = useState<ProductSizeVariant>(
    first?.sizeVariant ?? product.sizeOptions?.find((s) => s.variant === 'REGULAR')?.variant ?? product.sizeOptions?.[0]?.variant ?? 'REGULAR',
  );
  const [modIds, setModIds] = useState<string[]>(first?.selectedModifiers.map((m) => m.id) ?? []);
  const build = (s: ProductSizeVariant, ids: string[]): CartLineInput => ({
    product,
    qty: 1,
    sizeVariant: s,
    selectedModifiers: product.modifiers.filter((m) => ids.includes(m.id)),
    substitutionOverrides: {},
    orderType: first?.orderType ?? orderType,
  });
  const find = (s: ProductSizeVariant, ids: string[]) => lines.find((l) => lineKey(l) === lineKey(build(s, ids)));
  const [qtyText, setQtyText] = useState(String(first?.qty ?? 1));
  const existing = find(size, modIds);
  const line = build(size, modIds);
  const qty = clampQty(Number(qtyText));

  const choose = (s: ProductSizeVariant, ids: string[]) => {
    setSize(s);
    setModIds(ids);
    setQtyText(String(find(s, ids)?.qty ?? 1));
  };

  return (
    <Dialog label={name}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (qty > 0) onConfirm(existing ? { ...existing } : line, qty);
        }}
      >
        <div className="xc-qhead">
          {image?.trim() && <img key={image} src={image} alt="" referrerPolicy="no-referrer" onError={e => { e.currentTarget.hidden = true; }} />}
          <div>
            <h2>{name}</h2>
            <p>{t.unitPrice}: <b>{formatINR(unitPrice(line))}</b></p>
          </div>
        </div>
        {!!product.sizeOptions?.length && (
          <div className="xc-chips" role="group" aria-label={t.size}>
            {product.sizeOptions.map((s) => (
              <button type="button" key={s.variant} aria-pressed={size === s.variant} onClick={() => choose(s.variant, modIds)}>{s.label ?? s.variant}</button>
            ))}
          </div>
        )}
        {!!product.modifiers.length && (
          <div className="xc-chips" role="group" aria-label={t.extras}>
            {product.modifiers.map((m) => (
              <button
                type="button"
                key={m.id}
                aria-pressed={modIds.includes(m.id)}
                onClick={() => choose(size, modIds.includes(m.id) ? modIds.filter((x) => x !== m.id) : [...modIds, m.id])}
              >
                {m.name} +{formatINR(m.pricePaise)}
              </button>
            ))}
          </div>
        )}
        <div className="xc-stepper">
          <button type="button" aria-label="-" onClick={() => setQtyText(String(Math.max(1, qty - 1)))}><Minus /></button>
          <input aria-label={t.quantity} inputMode="numeric" value={qtyText} onChange={(e) => setQtyText(e.target.value.replace(/\D/g, '').slice(0, 5))} />
          <button type="button" aria-label="+" onClick={() => setQtyText(String(clampQty(qty + 1)))}><Plus /></button>
        </div>
        <div className="xc-quick">
          {[1, 2, 3, 4, 5].map((n) => (
            <button type="button" key={n} aria-pressed={qty === n} onClick={() => setQtyText(String(n))}>{n}</button>
          ))}
        </div>
        <p className="xc-subtotal">{t.subtotal} <b>{formatINR(unitPrice(line) * qty)}</b></p>
        <div className="xc-actions">
          <button type="button" className="xc-btn" onClick={onClose}>{t.cancel}</button>
          {existing && <button type="button" className="xc-btn xc-danger" onClick={() => onConfirm({ ...existing }, 0)}>{t.remove}</button>}
          <button type="submit" className="xc-btn xc-primary" disabled={qty < 1}>{existing ? t.update : t.add}</button>
        </div>
      </form>
    </Dialog>
  );
};

export const RetrieveDialog: React.FC<{
  bills: HeldBill[];
  products: Product[];
  language: Language;
  t: Copy;
  cartBusy: boolean;
  onRetrieve: (bill: HeldBill) => void;
  onDiscard: (bill: HeldBill) => void;
  onClose: () => void;
}> = ({ bills, products, language, t, cartBusy, onRetrieve, onDiscard, onClose }) => {
  const [open, setOpen] = useState('');
  const [confirming, setConfirming] = useState('');
  const [selection,select]=useState('');
  React.useEffect(()=>{
    if(!(window as any).paanagamTerminal)return;
    function key(e:KeyboardEvent){
      if(e.repeat||confirming||document.querySelector('.tools'))return;
      const digit=/^Numpad[0-9]$/.test(e.code)?e.code.slice(-1):e.key;
      if(/^\d$/.test(digit)){e.preventDefault();select((selection+digit).slice(-3))}
      if(e.key==='Escape')onClose();
      if(e.key==='Enter'&&selection){
        e.preventDefault();
        const bill=bills[Number(selection)-1];
        if(bill&&!cartBusy)onRetrieve(bill);
      }
    }
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  });
  return (
    <Dialog label={t.heldOrders} wide>
      <h2>{t.heldOrders} {selection}</h2>
      {cartBusy && <p className="xc-note">{t.cartBusy}</p>}
      <ul className="xc-held">
        {!bills.length && <li>{t.noHeld}</li>}
        {bills.map((bill,index) => {
          const s = heldSummary(bill, products);
          return (
            <li key={bill.id}>
              <div className="xc-heldrow">
                <b>{(window as any).paanagamTerminal?String(index+1)+' · ':''}{holdRef(bill.id)}</b>
                <span>{new Date(bill.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <span>{s.count} {t.items}</span>
                <b>{formatINR(s.amountPaise)}</b>
                <button type="button" className="xc-btn" aria-expanded={open === bill.id} onClick={() => setOpen(open === bill.id ? '' : bill.id)}>{t.preview}</button>
                <button type="button" className="xc-btn xc-primary" disabled={cartBusy} onClick={() => onRetrieve(bill)}>{t.take}</button>
                <button type="button" className="xc-btn xc-danger" onClick={() => (confirming === bill.id ? onDiscard(bill) : setConfirming(bill.id))}>
                  {confirming === bill.id ? t.confirmDiscard : t.discard}
                </button>
              </div>
              {open === bill.id && (
                <div className="xc-preview">
                  {s.rows.map((r, i) => (
                    <p key={i}><span>{r.qty} × {language === 'ta' && r.tamilName ? r.tamilName : r.name}</span><span>{formatINR(r.amountPaise)}</span></p>
                  ))}
                  {s.priceChanged && <p className="xc-note">{t.priceChanged}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="xc-actions"><button type="button" className="xc-btn" onClick={onClose}>{t.back}</button></div>
    </Dialog>
  );
};
