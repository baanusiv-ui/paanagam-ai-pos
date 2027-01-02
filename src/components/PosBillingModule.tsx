import { OrderTools } from './OrderTools';
import { redeemablePaise } from '../engines/osRewards';
import React, { useMemo, useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Banknote,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  History,
  Lock,
  MessageSquare,
  Minus,
  PauseCircle,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Settings2,
  ShoppingBag,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import {
  buildReceiptPdfDocument,
  calculatePosTotals,
  CartLineInput,
  formatWhatsAppReceiptText,
  parseTenderRupees,
  validateSplitPayments,
  resolveUnitPriceForSize,
} from '../engines/posEngine';
import {
  HeldBill,
  OrderType,
  PaymentSplit,
  Product,
  ProductModifier,
  ProductSizeVariant,
  ReceiptLanguage,
  ReturnRefundRecord,
  Sale,
  WhatsAppOutboxItem,
} from '../types/domain';
import { visibleSales, effectiveBranch, visibleHeldBills } from '../utils/navigation';
import { BillAdjustmentPanel } from './BillAdjustmentPanel';
import { printThermalReceipt } from '../utils/printReceipt';
import { formatINR, normalizeIndianPhone } from '../utils/formatters';

export const PosBillingModule: React.FC = () => {
  const {
    language,
    products,
    recipes,
    ingredients,
    batches,
    sales,
    selectedBranchId,
    whatsappConfig,
    completePosSale,
    sendWhatsAppReceipt,
    customers, brandLoyaltyConfig,
    heldBills,
    holdPosCart,
    resumeHeldBill,
    deleteHeldBill,
    returnRefunds,
    processReturnRefund,
    resolveRecipeImage,
    receiptPrinterConfig,
    updateReceiptPrinterConfig,
    activeShift,
    branches,
    openNewShift,
    sessionUser,
  } = useBusinessOS();

  const branchId=sessionUser?effectiveBranch(sessionUser.role,sessionUser.branchId,selectedBranchId):'';
  const scopedHeldBills=sessionUser?visibleHeldBills(heldBills,sessionUser.role,sessionUser.branchId,selectedBranchId,sessionUser.uid):[];
  const activeBranch = branches.find((b) => b.id === branchId) || branches[0];
  const isShiftOpen = Boolean(branchId && branchId!=='ALL' && activeShift && activeShift.branchId===branchId && activeShift.status === 'OPEN');

  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [catalogMode, setCatalogMode] = useState<'ALL' | 'FAVORITES' | 'RECENT'>('ALL');
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('paanagam_pos_favorites_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return products.slice(0, 4).map((p) => p.id);
  });
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [tableNumber, setTableNumber] = useState('T-04');
  const [lines, setLines] = useState<CartLineInput[]>([]);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI' | 'CARD' | 'SPLIT'>('UPI');
  const [cashSplitRupees, setCashSplitRupees] = useState('');
  const [cardSplit,setCardSplit]=useState('');
  const [upiSplitRupees, setUpiSplitRupees] = useState('');
  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);
  const [selectedMods, setSelectedMods] = useState<ProductModifier[]>([]);
  const [selectedSize, setSelectedSize] = useState<ProductSizeVariant>('REGULAR');
  const [selectedSubs, setSelectedSubs] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const checkoutInFlight = useRef(false);

  // Returns & Refunds Modal
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundSaleId, setRefundSaleId] = useState('');
  const [refundMethod, setRefundMethod] = useState<ReturnRefundRecord['refundMethod']>('UPI');
  const [refundReason, setRefundReason] = useState('');
  const [unpreparedConfirmed, setUnpreparedConfirmed] = useState(false);
  const [refundStatusMsg, setRefundStatusMsg] = useState('');

  // Thermal Printer Settings Modal
  const [showPrinterModal, setShowPrinterModal] = useState(false);
  const [printerSavedMsg, setPrinterSavedMsg] = useState('');
  const [printerForm, setPrinterForm] = useState(receiptPrinterConfig);

  // Completed Sale & Receipt Completion State
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [billQrUrl, setBillQrUrl] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('paanagam_pos_low_stock_threshold_v1');
      if (raw) {
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) return n;
      }
    } catch {
      // ignore
    }
    return 1500; // default 1500g / ml / nos threshold
  });

  // Cashier Shift Gate State
  const [showOpenShiftModal, setShowOpenShiftModal] = useState(false);
  const [shiftOpeningCashRupees, setShiftOpeningCashRupees] = useState('5000');
  const [shiftOpeningPettyRupees, setShiftOpeningPettyRupees] = useState(() =>
    String(Math.round((activeBranch?.pettyCashFloatPaise || 200000) / 100))
  );
  const [shiftFeedback, setShiftFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (activeBranch?.pettyCashFloatPaise) {
      setShiftOpeningPettyRupees(String(Math.round(activeBranch.pettyCashFloatPaise / 100)));
    }
  }, [activeBranch?.pettyCashFloatPaise]);

  const handleOpenShiftSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cashPaise = Math.round((Number(shiftOpeningCashRupees) || 0) * 100);
    const pettyPaise = Math.round((Number(shiftOpeningPettyRupees) || 0) * 100);

    if (cashPaise <= 0) {
      setError('Please specify a valid opening cash drawer float (minimum ₹1).');
      return;
    }

    openNewShift(cashPaise, pettyPaise);
    setShowOpenShiftModal(false);
    setError('');
    setShiftFeedback(
      `Cashier shift opened successfully for ${activeBranch?.name || 'Valayapatty'}. POS Register is now active!`
    );
    setTimeout(() => setShiftFeedback(null), 6000);
  };

  useEffect(() => {
    if (completedSale) {
      const payload = JSON.stringify({
        billNo: completedSale.billNumber,
        total: completedSale.totalPaise,
        method: completedSale.paymentMethod,
        items: completedSale.items.map((i) => ({ name: i.name, qty: i.qty, price: i.unitPricePaise })),
        date: completedSale.createdAt,
        branch: completedSale.branchId,
        project: 'paanagam-pos',
      });
      QRCode.toDataURL(payload, { width: 220, margin: 2 }, (err, url) => {
        if (!err && url) setBillQrUrl(url);
      });
    } else {
      setBillQrUrl(null);
    }
  }, [completedSale]);
  const [customerPhoneInput, setCustomerPhoneInput] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [receiptLang, setReceiptLang] = useState<ReceiptLanguage>('ta');
  const [waFormat, setWaFormat] = useState<'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE'>('TEXT');
  const [waResult, setWaResult] = useState<{
    status: string;
    detail: string;
    item?: WhatsAppOutboxItem;
  } | null>(null);

  const toggleFavorite = (e: React.MouseEvent, productId: string) => {
    e.stopPropagation();
    setFavoriteIds((prev) => {
      const next = prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId];
      try {
        localStorage.setItem('paanagam_pos_favorites_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const recentProductIds = useMemo(() => {
    const ids: string[] = [];
    for (const sale of sales) {
      if (sale.paymentStatus === 'REFUNDED') continue;
      for (const item of sale.items) {
        if (!ids.includes(item.productId)) {
          ids.push(item.productId);
        }
        if (ids.length >= 12) break;
      }
      if (ids.length >= 12) break;
    }
    return ids;
  }, [sales]);

  const categories = useMemo(
    () => ['ALL', ...Array.from(new Set(products.map((p) => p.category)))],
    [products]
  );

  const productStockStatus = useMemo(() => {
    const map = new Map<string, { ok: boolean; label: string }>();
    const branchStockByIng = new Map<string, number>();
    for (const b of batches) {
      if (b.branchId === branchId && b.remainingQty > 0) {
        branchStockByIng.set(
          b.ingredientId,
          (branchStockByIng.get(b.ingredientId) || 0) + b.remainingQty
        );
      }
    }
    for (const p of products) {
      const rec = recipes.find((r) => r.id === p.recipeId);
      if (!rec || rec.ingredients.length === 0) {
        map.set(p.id, { ok: true, label: 'Ready' });
        continue;
      }
      const primaryLines = rec.ingredients.filter(
        (l) => !l.roleInRecipe || l.roleInRecipe === 'PRIMARY' || l.roleInRecipe === 'SEMI_FINISHED'
      );
      const checkLines = primaryLines.length > 0 ? primaryLines : rec.ingredients;
      const missingPrimary = checkLines.some(
        (l) => (branchStockByIng.get(l.ingredientId) || 0) <= 0
      );
      map.set(p.id, missingPrimary ? { ok: false, label: 'Low FIFO' } : { ok: true, label: 'In Stock' });
    }
    return map;
  }, [products, recipes, batches, branchId]);

  const ingredientRemainingStockMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of batches) {
      if (b.branchId === branchId && b.remainingQty > 0) {
        map.set(b.ingredientId, (map.get(b.ingredientId) || 0) + b.remainingQty);
      }
    }
    return map;
  }, [batches, branchId]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.available || p.productType === 'RESALE') return false;
      if (catalogMode === 'FAVORITES' && !favoriteIds.includes(p.id)) return false;
      if (catalogMode === 'RECENT' && !recentProductIds.includes(p.id)) return false;
      const catMatch = selectedCategory === 'ALL' || p.category === selectedCategory;
      const qMatch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.tamilName.toLowerCase().includes(q) ||
        p.barcode.includes(q) ||
        p.sku.toLowerCase().includes(q);
      return catMatch && qMatch;
    });
  }, [products, selectedCategory, search, catalogMode, favoriteIds, recentProductIds]);

  const [memberPhone,setMemberPhone]=useState('');
  const [redeem,setRedeem]=useState(false);
  const member=memberPhone.length===10 ? customers.find(c=>!c.optedOut && c.phone.replace(/\D/g,'').endsWith(memberPhone)) : undefined;
  const reward=redeemablePaise(calculatePosTotals(lines,discountPercent,0).subtotalPaise,member,brandLoyaltyConfig.loyaltyRule);
  const loyaltyRedeemPaise=redeem?reward:0;
  function resetBill(){
    setLines([]); setDiscountPercent(0); setCashSplitRupees(''); setUpiSplitRupees(''); setCardSplit('');
    setMemberPhone(''); setRedeem(false);
  }
  const totals = useMemo(
    () => calculatePosTotals(lines, discountPercent, loyaltyRedeemPaise),
    [lines, discountPercent, loyaltyRedeemPaise]
  );

  const dineInQty = useMemo(
    () =>
      lines
        .filter((l) => (l.orderType || orderType) === 'DINE_IN')
        .reduce((s, l) => s + l.qty, 0),
    [lines, orderType]
  );
  const takeawayQty = useMemo(
    () =>
      lines
        .filter((l) => (l.orderType || orderType) === 'TAKEAWAY')
        .reduce((s, l) => s + l.qty, 0),
    [lines, orderType]
  );
  const isCombinedOrder = dineInQty > 0 && takeawayQty > 0;
  const effectiveOrderType: OrderType = isCombinedOrder
    ? 'DINE_IN_TAKEAWAY'
    : takeawayQty > 0 && dineInQty === 0
    ? 'TAKEAWAY'
    : dineInQty > 0 && takeawayQty === 0
    ? 'DINE_IN'
    : orderType;

  const addToCart = (
    product: Product,
    mods: ProductModifier[] = [],
    sizeVariant: ProductSizeVariant = 'REGULAR',
    substitutionOverrides: Record<string, string> = {},
    lineOrderType: 'DINE_IN' | 'TAKEAWAY' = orderType,
    quantity = 1
  ) => {
    setError('');
    setLines((prev) => {
      const modKey = mods.map((m) => m.id).sort().join(',');
      const subsKey = Object.entries(substitutionOverrides)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(',');
      const idx = prev.findIndex(
        (l) =>
          l.product.id === product.id &&
          (l.orderType || orderType) === lineOrderType &&
          (l.sizeVariant || 'REGULAR') === sizeVariant &&
          l.selectedModifiers.map((m) => m.id).sort().join(',') === modKey &&
          Object.entries(l.substitutionOverrides || {})
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v}`)
            .join(',') === subsKey
      );
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + quantity } : l));
      }
      return [
        ...prev,
        {
          product,
          qty: quantity,
          selectedModifiers: mods,
          sizeVariant,
          substitutionOverrides,
          orderType: lineOrderType,
        },
      ];
    });
  };

  const toggleLineOrderType = (idx: number) => {
    setLines((prev) => {
      const current = prev[idx];
      if (!current) return prev;
      const nextType: 'DINE_IN' | 'TAKEAWAY' =
        (current.orderType || orderType) === 'DINE_IN' ? 'TAKEAWAY' : 'DINE_IN';
      const modKey = current.selectedModifiers.map((m) => m.id).sort().join(',');
      const subsKey = Object.entries(current.substitutionOverrides || {})
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(',');
      const matchIdx = prev.findIndex(
        (l, i) =>
          i !== idx &&
          l.product.id === current.product.id &&
          (l.orderType || orderType) === nextType &&
          (l.sizeVariant || 'REGULAR') === (current.sizeVariant || 'REGULAR') &&
          l.selectedModifiers.map((m) => m.id).sort().join(',') === modKey &&
          Object.entries(l.substitutionOverrides || {})
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v}`)
            .join(',') === subsKey
      );
      if (matchIdx >= 0) {
        return prev
          .map((l, i) => (i === matchIdx ? { ...l, qty: l.qty + current.qty } : l))
          .filter((_, i) => i !== idx);
      }
      return prev.map((l, i) => (i === idx ? { ...l, orderType: nextType } : l));
    });
  };

  const handleProductTap = (product: Product) => {
    const prodRecipe = recipes.find((r) => r.id === product.recipeId);
    const hasSubstitutes = prodRecipe?.ingredients.some(
      (l) => l.substitutes && l.substitutes.length > 0
    );
    const hasSizes = (product.sizeOptions?.length || 0) > 0;
    if (product.modifiers.length > 0 || hasSizes || hasSubstitutes) {
      setModifierProduct(product);
      setSelectedMods([]);
      setSelectedSize(
        product.sizeOptions?.find((s) => s.variant === 'REGULAR')?.variant ||
          product.sizeOptions?.[0]?.variant ||
          'REGULAR'
      );
      setSelectedSubs({});
    } else {
      addToCart(product, [], 'REGULAR', {}, orderType);
    }
  };

  const updateQty = (idx: number, delta: number) => {
    setLines((prev) =>
      prev
        .map((l, i) => (i === idx ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0)
    );
  };

  const handleHoldCart = () => {
    if (lines.length === 0) return;
    const held=holdPosCart({
      label:
        effectiveOrderType === 'DINE_IN_TAKEAWAY'
          ? `Dine In + Takeaway (${tableNumber})`
          : effectiveOrderType === 'DINE_IN'
          ? `Table ${tableNumber}`
          : 'Takeaway',
      orderType: effectiveOrderType,
      tableNumber: dineInQty > 0 ? tableNumber : undefined,
      discountPercent,
      lines,
    });
    if(!held){setError('Select an authorized outlet before holding this cart.');return;}
    resetBill();
  };

  const handleResumeCart = (held: HeldBill) => {
    if(lines.length){setError('Hold or clear the current cart before resuming another.');return;}
    if(held.lines.some(l=>!products.some(p=>p.id===l.productId&&p.available&&p.productType!=='RESALE'&&l.modifierIds.every(id=>p.modifiers.some(m=>m.id===id))))){setError('Held cart contains unavailable items or changed modifiers. Review it before resuming.');return;}
    const target=resumeHeldBill(held.id);
    if(!target){setError('Held cart is unavailable in this outlet or session.');return;}
    const restoredLines: CartLineInput[] = [];
    const fallbackType: 'DINE_IN' | 'TAKEAWAY' =
      target.orderType === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN';
    for (const hl of target.lines) {
      const product = products.find((p) => p.id === hl.productId);
      if (!product) continue;
      const selectedModifiers = product.modifiers.filter((m) => hl.modifierIds.includes(m.id));
      restoredLines.push({
        product,
        qty: hl.qty,
        selectedModifiers,
        sizeVariant: hl.sizeVariant || 'REGULAR',
        substitutionOverrides: hl.substitutionOverrides || {},
        orderType: hl.orderType || fallbackType,
      });
    }
    setLines(restoredLines);
    setOrderType(target.orderType === 'TAKEAWAY' ? 'TAKEAWAY' : 'DINE_IN');
    setTableNumber(target.tableNumber || 'T-04');
    setDiscountPercent(target.discountPercent || 0);
  };

  const handleCompleteSale = async (opts?: { forceCash?: boolean; autoPrint?: boolean }) => {
    if (checkoutInFlight.current) return;
    if (!isShiftOpen) {
      setError('Shift check failed: An active cashier shift must be opened before billing.');
      setShowOpenShiftModal(true);
      return;
    }
    if (lines.length === 0) {
      setError('Add at least one menu item before billing.');
      return;
    }
    checkoutInFlight.current = true;
    setError('');
    setSubmitting(true);

    try {
    const isQuickCash = Boolean(opts?.forceCash);
    if (isQuickCash) {
      setPaymentMode('CASH');
    }

    let splits: PaymentSplit[] = [];
    if (isQuickCash) {
      splits = [{ method: 'CASH', amountPaise: totals.totalPaise }];
    } else if (paymentMode === 'SPLIT') {
      let cashP: number, upiP: number, cardP: number;
      try {
        cashP = parseTenderRupees(cashSplitRupees);
        cardP = parseTenderRupees(cardSplit);
        upiP = parseTenderRupees(upiSplitRupees);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Invalid split payment.');
        return;
      }
      if (cashP > 0) splits.push({ method: 'CASH', amountPaise: cashP });
      if (cardP > 0) splits.push({ method:'CARD', amountPaise:cardP });
      if (upiP > 0) splits.push({ method: 'UPI', amountPaise: upiP });
    } else {
      splits = [{ method: paymentMode, amountPaise: totals.totalPaise }];
    }

    const paymentCheck = validateSplitPayments(totals.totalPaise, splits);
    if (!paymentCheck.valid) {
      setError(paymentCheck.error || 'Payment does not match the bill total.');
      return;
    }
    const txId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const normalizedLines = lines.map((l) => ({
      ...l,
      orderType: l.orderType || orderType,
    }));
    const res = await completePosSale({
      lines: normalizedLines,
      orderType: effectiveOrderType,
      tableNumber: dineInQty > 0 ? tableNumber : undefined,
      discountPercent,
      splits,
      loyaltyRedeemPaise, customerPhone: member?.phone,
      txId,
    });
    if (!res.ok || !res.sale) {
      setError(res.error || 'Could not complete sale.');
      return;
    }

    setCompletedSale(res.sale);
    setWaResult(null);
    setCustomerPhoneInput('');
    setConsentChecked(false);
    resetBill();
    if (opts?.autoPrint || receiptPrinterConfig.autoPrintOnSale) {
      handlePrintReceipt(res.sale);
    }
    } catch {
      setError('Checkout or receipt action did not finish. Review bill history and pending transactions before attempting another payment.');
    } finally {
      checkoutInFlight.current = false;
      setSubmitting(false);
    }
  };

  const getLogoDataUrl = (): Promise<string | undefined> =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 128;
          canvas.height = img.naturalHeight || 128;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(undefined);
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } catch {
          resolve(undefined);
        }
      };
      img.onerror = () => resolve(undefined);
      img.src = '/src/assets/images/paanagam_brand_logo_1795600408911.jpg';
    });

  const handlePrintReceipt = (sale: Sale) => printThermalReceipt(sale, receiptPrinterConfig, receiptLang);

  const handleDownloadPdf = async (sale: Sale) => {
    const logoDataUrl = await getLogoDataUrl();
    const doc = buildReceiptPdfDocument(sale, logoDataUrl);
    doc.save(`${sale.billNumber}.pdf`);
  };

  const handleSendWhatsApp = async (alsoPrint = false) => {
    if (!completedSale) return;
    if (alsoPrint) {
      handlePrintReceipt(completedSale);
    }
    const phoneCheck = normalizeIndianPhone(customerPhoneInput);
    if (!phoneCheck.valid) {
      setWaResult({
        status: 'VALIDATION_ERROR',
        detail: phoneCheck.error || 'Invalid mobile number.',
      });
      return;
    }
    const res = await sendWhatsAppReceipt({
      sale: completedSale,
      phoneInput: phoneCheck.e164,
      consentGiven: consentChecked,
      format: waFormat,
      language: receiptLang,
    });
    if (!res.ok) {
      setWaResult({
        status: res.item?.status || 'FAILED',
        detail: res.error || 'Failed to queue WhatsApp receipt.',
        item: res.item,
      });
      return;
    }
    setWaResult({
      status: res.item?.status || 'QUEUED',
      detail:
        res.item?.status === 'DISABLED'
          ? 'WhatsApp integration is disabled by default. Stored safely in outbox as DISABLED.'
          : res.item?.status === 'QUEUED'
          ? 'Offline mode: saved to encrypted outbox for sync.'
          : `Receipt ${res.item?.status} to ${phoneCheck.display} (${res.item?.idempotencyKey})`,
      item: res.item,
    });
  };

  const refundableSales = useMemo(
    () => sessionUser ? visibleSales(sales, sessionUser.role, sessionUser.branchId, selectedBranchId, sessionUser.uid).filter(s => s.paymentStatus !== 'REFUNDED' && s.kdsStatus !== 'CANCELLED') : [],
    [sales, sessionUser, selectedBranchId]
  );

  const handleProcessRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    setRefundStatusMsg('');
    const targetId = refundSaleId || refundableSales[0]?.id;
    if (!targetId) {
      setRefundStatusMsg('No eligible paid bill available to refund.');
      return;
    }
    const res = await processReturnRefund({
      saleId: targetId,
      reason: refundReason.trim() || 'Guest return at POS counter',
      refundMethod,
      unpreparedConfirmed,
    });
    if (!res.ok) {
      setRefundStatusMsg(res.error || 'Refund failed.');
      return;
    }
    setRefundStatusMsg(
      `Refund ${res.record?.billNumber} posted (${formatINR(res.record?.amountPaise || 0)} · ${res.record?.stockAction}).`
    );
    setRefundReason('');
    setUnpreparedConfirmed(false);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-20 lg:pb-0">
      <OrderTools key={branchId} branch={branchId} products={products} ta={language==='ta'} busy={submitting}
        hold={handleHoldCart} clear={resetBill} apply={(items,channel,table,payment)=>{
          if(table && dineInQty && table!==tableNumber){alert('Hold the existing table before adding another.');return false;}
          if(channel)setOrderType(channel);
          if(table)setTableNumber(table);
          if(payment)setPaymentMode(payment);
          for(const item of items)addToCart(item.product,[],'REGULAR',{},channel||orderType,item.quantity);
          return true;
        }}/>
      {/* Cashier Shift Status Banner & Gate */}
      <div className="lg:col-span-12">
        {!isShiftOpen || !activeShift ? (
          <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-rose-500/10 to-amber-500/15 border-2 border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-start sm:items-center gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Lock className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-200">
                    Shift Closed · Register Gated
                  </span>
                  <span className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                    Branch: <strong>{activeBranch?.name || 'Valayapatty Outlet'}</strong>
                  </span>
                </div>
                <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2] mt-1 font-medium">
                  SOP Governance: Cashier shift must be opened with verified opening cash drawer float before billing or taking payment.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowOpenShiftModal(true)}
              className="self-start sm:self-auto min-h-[42px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-2 shadow-sm shrink-0 transition-colors"
            >
              <Clock className="w-4 h-4" />
              <span>Open Cashier Shift Now</span>
            </button>
          </div>
        ) : (
          <div className="px-4 py-2.5 rounded-xl bg-[#1E4D3B]/10 border border-[#1E4D3B]/20 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap text-[#1E4D3B] dark:text-[#6EE7B7]">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <span className="font-bold">Register Active</span>
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">·</span>
              <span className="font-mono-tabular">Shift #{activeShift.id.slice(-8)}</span>
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">·</span>
              <span>Cashier: <strong className="font-semibold">{activeShift.cashierName}</strong></span>
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">·</span>
              <span>Opening Drawer: <strong className="font-semibold font-mono-tabular">{formatINR(activeShift.openingCashPaise)}</strong></span>
              <span className="text-[#6B5D57] dark:text-[#B6A9A2]">·</span>
              <span>Opened {new Date(activeShift.openedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] font-mono-tabular">
                {activeShift.deviceId || 'POS-TERM-VLP-01'}
              </span>
              <button
                type="button"
                onClick={() => setShowOpenShiftModal(true)}
                className="px-2 py-0.5 rounded text-[10px] font-semibold border border-[#1E4D3B]/30 hover:bg-[#1E4D3B]/10"
                title="Switch shift or adjust drawer float"
              >
                New Shift
              </button>
            </div>
          </div>
        )}

        {shiftFeedback && (
          <div className="mt-2.5 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{shiftFeedback}</span>
            </div>
            <button
              type="button"
              onClick={() => setShiftFeedback(null)}
              className="text-xs opacity-75 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Left: Touch Catalog */}
      <div className="lg:col-span-7 space-y-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6B5D57]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                language === 'ta'
                  ? 'பொருள் பெயர், SKU அல்லது பார்கோடு...'
                  : 'Search item, Tamil name, SKU or barcode...'
              }
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowScanner(true)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#1E4D3B] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm hover:opacity-90"
            title="Scan item barcode with camera or manual code"
          >
            <Camera className="w-4 h-4" />
            <span className="hidden sm:inline">Scan Barcode</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setRefundStatusMsg('');
              setRefundSaleId(refundableSales[0]?.id || '');
              setUnpreparedConfirmed(false);
                setShowRefundModal(true);
            }}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold flex items-center gap-1.5 hover:border-[#6B1D2F]"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#6B1D2F] dark:text-[#EAB344]" />
            Returns ({returnRefunds.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setPrinterSavedMsg('');
              setPrinterForm(receiptPrinterConfig);
              setShowPrinterModal(true);
            }}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold flex items-center gap-1.5 hover:border-[#6B1D2F]"
          >
            <Settings2 className="w-3.5 h-3.5 text-[#1E4D3B] dark:text-[#6EE7B7]" />
            Printer ({receiptPrinterConfig.paperWidthMm}mm)
          </button>
        </div>

        {scopedHeldBills.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-[#D99B26]/10 border border-[#D99B26]/30">
            <span className="text-[11px] font-semibold text-[#6B1D2F] dark:text-[#EAB344]">
              Held Bills ({scopedHeldBills.length}):
            </span>
            {scopedHeldBills.map((h) => (
              <div
                key={h.id}
                className="flex items-center gap-1 rounded-lg bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] px-2.5 py-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => handleResumeCart(h)}
                  className="font-semibold text-[#6B1D2F] dark:text-[#EAB344] hover:underline"
                >
                  Resume {h.label} ({h.lines.reduce((s, l) => s + l.qty, 0)})
                </button>
                <button
                  type="button"
                  onClick={() => deleteHeldBill(h.id)}
                  title="Discard held bill"
                  className="text-[#6B5D57] hover:text-red-600 ml-1"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Catalog View Switch + Categories */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
            {(
              [
                { id: 'ALL', label: 'All Menu', icon: null },
                { id: 'FAVORITES', label: `Favorites (${favoriteIds.length})`, icon: Star },
                { id: 'RECENT', label: `Recent (${recentProductIds.length})`, icon: History },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setCatalogMode(mode.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1 ${
                    catalogMode === mode.id
                      ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                      : 'text-[#6B5D57]'
                  }`}
                >
                  {Icon && <Icon className="w-3 h-3" />}
                  {mode.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
                selectedCategory === cat
                  ? 'bg-[#6B1D2F] text-white'
                  : 'bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {filteredProducts.map((product) => {
            const resolvedImg = resolveRecipeImage({
              productId: product.id,
              recipeId: product.recipeId,
              sku: product.sku,
              category: product.category,
              title: product.name,
            });
            const stockInfo = productStockStatus.get(product.id);
            const isFav = favoriteIds.includes(product.id);
            return (
              <button
                key={product.id}
                onClick={() => handleProductTap(product)}
                className="relative text-left rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-hidden hover:border-[#6B1D2F] transition flex flex-col justify-between min-h-[164px]"
              >
                <div className="relative w-full h-24 bg-[#F3ECE1] dark:bg-[#261E1D]">
                  <img
                    src={resolvedImg.url}
                    alt={product.name}
                    title={`${resolvedImg.tierLabel}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-24 object-cover"
                  />
                  <span
                    onClick={(e) => toggleFavorite(e, product.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') toggleFavorite(e as unknown as React.MouseEvent, product.id);
                    }}
                    title={isFav ? 'Remove from Favorites' : 'Pin to Favorites'}
                    className={`absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-sm ${
                      isFav
                        ? 'bg-[#D99B26] text-white'
                        : 'bg-black/40 text-white/80 hover:bg-black/60'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" />
                  </span>
                  {stockInfo && (
                    <span
                      className={`absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        stockInfo.ok
                          ? 'bg-[#1E4D3B]/90 text-white'
                          : 'bg-amber-600/90 text-white'
                      }`}
                    >
                      {stockInfo.label}
                    </span>
                  )}
                </div>
                <div className="p-3 space-y-1 w-full">
                  <p className="font-semibold text-sm leading-snug line-clamp-2">
                    {language === 'ta' ? product.tamilName : product.name}
                  </p>
                  <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] truncate">
                    {language === 'ta' ? product.name : product.tamilName}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="font-mono-tabular font-bold text-sm text-[#6B1D2F] dark:text-[#EAB344]">
                      {formatINR(product.pricePaise)}
                    </span>
                    <span className="text-[11px] text-[#6B5D57]">
                      {product.sizeOptions?.length || product.modifiers.length > 0
                        ? '+ Sizes / Add-ons'
                        : 'Tap +'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Bill Builder */}
      <div
        id="pos-bill-builder"
        className="lg:col-span-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-5 flex flex-col justify-between space-y-4"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold">Current Order</h2>
              {isCombinedOrder && (
                <p className="text-[11px] font-semibold text-[#1E4D3B] dark:text-[#6EE7B7]">
                  Combined Single Payment · {dineInQty} Dine In + {takeawayQty} Takeaway
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 text-[11px] bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] px-2 py-1 rounded-lg">
                <span className="text-[#6B5D57]">Low Stock Alert Threshold:</span>
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={lowStockThreshold}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 1500;
                    setLowStockThreshold(val);
                    try {
                      localStorage.setItem('paanagam_pos_low_stock_threshold_v1', String(val));
                    } catch {
                      // ignore
                    }
                  }}
                  className="w-16 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-1.5 py-0.5 text-right font-mono-tabular"
                  title="Flag cart items when underlying ingredient remaining quantity is below this threshold"
                />
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
              {(['DINE_IN', 'TAKEAWAY'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setOrderType(t)}
                  className={`px-2.5 py-1 rounded text-xs font-medium ${
                    orderType === t
                      ? 'bg-[#1E4D3B] text-white'
                      : 'bg-[#FAF6F0] dark:bg-[#261E1D]'
                  }`}
                >
                  {t === 'DINE_IN' ? 'Dine In' : 'Takeaway'}
                </button>
              ))}
            </div>

          {(orderType === 'DINE_IN' || dineInQty > 0) && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[#6B5D57]">Table:</span>
              {['T-01', 'T-02', 'T-03', 'T-04', 'T-05'].map((tbl) => (
                <button
                  key={tbl}
                  type="button"
                  onClick={() => setTableNumber(tbl)}
                  className={`px-2.5 py-1 rounded border font-mono-tabular ${
                    tableNumber === tbl
                      ? 'border-[#6B1D2F] bg-[#6B1D2F]/10 font-semibold'
                      : 'border-[#E6DDD0] dark:border-[#2E2422]'
                  }`}
                >
                  {tbl}
                </button>
              ))}
            </div>
          )}

          <div className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422] max-h-64 overflow-y-auto">
            {lines.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#6B5D57] dark:text-[#B6A9A2]">
                Tap menu items on the left to start billing. Switch Dine In / Takeaway anytime to combine both in one bill.
              </p>
            ) : (
              lines.map((line, idx) => {
                const baseUnitPaise = resolveUnitPriceForSize(line.product, line.sizeVariant);
                const subEntries = Object.entries(line.substitutionOverrides || {});
                const lineMode = line.orderType || orderType;

                // Check if any ingredient in product recipe falls below threshold
                const prodRecipe = recipes.find((r) => r.id === line.product.recipeId);
                let isLowStock = false;
                let lowStockIngredientName = '';
                let remainingQtyForLow = 0;
                if (prodRecipe) {
                  for (const ingLine of prodRecipe.ingredients) {
                    const rem = ingredientRemainingStockMap.get(ingLine.ingredientId) ?? 999999;
                    if (rem <= lowStockThreshold) {
                      isLowStock = true;
                      const ingObj = ingredients.find((i) => i.id === ingLine.ingredientId);
                      lowStockIngredientName = ingObj?.name || ingLine.ingredientId;
                      remainingQtyForLow = rem;
                      break;
                    }
                  }
                }

                return (
                  <div key={idx} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-sm font-medium truncate">
                          {line.product.name}
                          {line.sizeVariant && line.sizeVariant !== 'REGULAR'
                            ? ` (${line.sizeVariant})`
                            : ''}
                        </p>
                        <button
                          type="button"
                          onClick={() => toggleLineOrderType(idx)}
                          title="Click to switch item between Dine In and Takeaway"
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                            lineMode === 'TAKEAWAY'
                              ? 'border-[#D99B26]/50 bg-[#D99B26]/10 text-[#8A5A00] dark:text-[#EAB344]'
                              : 'border-[#1E4D3B]/40 bg-[#1E4D3B]/10 text-[#1E4D3B] dark:text-[#6EE7B7]'
                          }`}
                        >
                          {lineMode === 'TAKEAWAY' ? 'Takeaway' : 'Dine In'}
                        </button>
                        {isLowStock && (
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40 animate-pulse"
                            title={`Low Stock Flag: ${lowStockIngredientName} remaining stock (${remainingQtyForLow}) is at or below threshold (${lowStockThreshold})`}
                          >
                            ⚠️ Low Stock ({lowStockIngredientName}: {remainingQtyForLow})
                          </span>
                        )}
                      </div>
                      {line.selectedModifiers.length > 0 && (
                        <p className="text-xs text-[#6B5D57]">
                          + {line.selectedModifiers.map((m) => m.name).join(', ')}
                        </p>
                      )}
                      {subEntries.length > 0 && (
                        <p className="text-[11px] text-[#1E4D3B] dark:text-[#6EE7B7]">
                          Sub:{' '}
                          {subEntries
                            .map(([, subId]) => ingredients.find((i) => i.id === subId)?.name || subId)
                            .join(', ')}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => updateQty(idx, -1)}
                        className="w-7 h-7 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] flex items-center justify-center"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-6 text-center font-mono-tabular text-sm font-semibold">
                        {line.qty}
                      </span>
                      <button
                        onClick={() => updateQty(idx, 1)}
                        className="w-7 h-7 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] flex items-center justify-center"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-20 text-right font-mono-tabular text-sm font-semibold">
                        {formatINR(
                          (baseUnitPaise +
                            line.selectedModifiers.reduce((a, m) => a + m.pricePaise, 0)) *
                            line.qty
                        )}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="space-y-3 border-t border-[#E6DDD0] dark:border-[#2E2422] pt-3">
          <div className="flex items-center justify-between text-xs">
            <span>Member phone</span>
            <input className="w-36 border p-2" type="tel" placeholder="Optional · 10 digits" value={memberPhone} onChange={e=>{setMemberPhone(e.target.value.replace(/\D/g,'').slice(0,10));setRedeem(false)}}/>
          </div>
          {member && <label className="block text-xs"><input type="checkbox" checked={redeem && reward>0} disabled={!reward}
            onChange={e=>setRedeem(e.target.checked)}/> {member.name} · Redeem {formatINR(reward)} (up to 20%)</label>}
          <div className="flex items-center justify-between text-xs">
            <label>Discount ₹ <input className="w-20 border p-1" type="number" min="0" step=".01"
              max={totals.subtotalPaise/200} disabled={!totals.subtotalPaise}
              value={Math.round(totals.subtotalPaise*discountPercent/100)/100}
              onChange={e=>setDiscountPercent(Math.max(0,Math.min(50,Number(e.target.value)*10000/totals.subtotalPaise)))}/></label>
            <span>Discount (%)</span>
            <input
              type="number"
              min={0}
              max={50}
              value={discountPercent}
              onChange={(e) => setDiscountPercent(Number(e.target.value) || 0)}
              className="w-20 rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2 py-1 text-right font-mono-tabular"
            />
          </div>
          {lines.length>0&&<BillAdjustmentPanel lines={lines}/>}
          <div className="space-y-1 text-sm">
            <div className="flex justify-between text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              <span>Taxable Subtotal</span>
              <span className="font-mono-tabular">{formatINR(totals.subtotalPaise)}</span>
            </div>
            <div className="flex justify-between text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              <span>Discount</span>
              <span className="font-mono-tabular">-{formatINR(totals.discountPaise)}</span>
            </div>
            <div className="flex justify-between text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              <span>GST (CGST + SGST)</span>
              <span className="font-mono-tabular">{formatINR(totals.taxPaise)}</span>
            </div>
            <div className="flex justify-between text-lg font-bold pt-1">
              <span>Payable Total</span>
              <span className="font-mono-tabular text-[#6B1D2F] dark:text-[#EAB344]">
                {formatINR(totals.totalPaise)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {(['UPI', 'CASH', 'CARD', 'SPLIT'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setPaymentMode(m)}
                className={`py-2 rounded-lg text-xs font-semibold border ${
                  paymentMode === m
                    ? 'bg-[#6B1D2F] text-white border-[#6B1D2F]'
                    : 'border-[#E6DDD0] dark:border-[#2E2422]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          {paymentMode === 'SPLIT' && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Cash ₹"
                placeholder="Cash ₹"
                value={cashSplitRupees}
                onChange={(e) => setCashSplitRupees(e.target.value)}
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
              />
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Card ₹" placeholder="Card ₹" value={cardSplit} onChange={e=>setCardSplit(e.target.value)}
                className="rounded-lg border px-2.5 py-2"
              />
              <input type="text" inputMode="decimal" autoComplete="off"
                aria-label="UPI ₹"
                placeholder="UPI ₹"
                value={upiSplitRupees}
                onChange={(e) => setUpiSplitRupees(e.target.value)}
                className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
              />
            </div>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}

          {!isShiftOpen && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium">
                <Lock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                <span>Shift closed: Open cashier shift to complete billing</span>
              </div>
              <button
                type="button"
                onClick={() => setShowOpenShiftModal(true)}
                className="underline font-bold text-amber-700 dark:text-amber-300 hover:opacity-80"
              >
                Open Shift
              </button>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleHoldCart}
                disabled={lines.length === 0}
                className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
              >
                <PauseCircle className="w-4 h-4" /> Hold
              </button>
              <button
                type="button"
                onClick={resetBill}
                disabled={lines.length === 0}
                aria-label="Clear bill"
                className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold disabled:opacity-40"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!isShiftOpen) {
                    setError('Shift check failed: An active cashier shift must be opened before billing.');
                    setShowOpenShiftModal(true);
                    return;
                  }
                  handleCompleteSale();
                }}
                disabled={submitting || lines.length === 0}
                className={`min-h-[44px] flex-1 py-2.5 rounded-xl font-semibold text-sm hover:opacity-95 disabled:opacity-50 flex items-center justify-center gap-2 ${
                  !isShiftOpen ? 'bg-amber-600 text-white' : 'bg-[#1E4D3B] text-white'
                }`}
              >
                {!isShiftOpen ? (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>Open Shift to Bill</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="w-4 h-4" />
                    <span>{submitting ? 'Posting...' : `Collect ${formatINR(totals.totalPaise)}`}</span>
                  </>
                )}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!isShiftOpen) {
                  setError('Shift check failed: An active cashier shift must be opened before processing cash.');
                  setShowOpenShiftModal(true);
                  return;
                }
                handleCompleteSale({ forceCash: true, autoPrint: true });
              }}
              disabled={submitting || lines.length === 0}
              className={`min-h-[44px] w-full py-2.5 px-3 rounded-xl font-semibold text-sm hover:opacity-95 disabled:opacity-50 flex items-center justify-center gap-2 ${
                !isShiftOpen ? 'bg-amber-700 text-white' : 'bg-[#6B1D2F] text-white'
              }`}
            >
              {!isShiftOpen ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Open Shift Required for Cash Bill</span>
                </>
              ) : (
                <>
                  <Banknote className="w-4 h-4" />
                  <span>
                    {submitting ? 'Processing Cash...' : `Quick Pay · Cash & Print ${formatINR(totals.totalPaise)}`}
                  </span>
                  <Printer className="w-3.5 h-3.5 opacity-85" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Size Variant, Modifiers & Ingredient Substitution Modal */}
      {modifierProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-5 space-y-4">
            <div>
              <h3 className="text-lg font-bold">{modifierProduct.name}</h3>
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                Select portion size, optional add-ons, or BOM ingredient substitutions
              </p>
            </div>

            {modifierProduct.sizeOptions && modifierProduct.sizeOptions.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#6B5D57]">Size Variation</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {modifierProduct.sizeOptions.map((opt) => (
                    <button
                      key={opt.variant}
                      type="button"
                      onClick={() => setSelectedSize(opt.variant)}
                      className={`p-2.5 rounded-xl border text-left text-xs ${
                        selectedSize === opt.variant
                          ? 'border-[#6B1D2F] bg-[#6B1D2F]/10 font-semibold'
                          : 'border-[#E6DDD0] dark:border-[#2E2422]'
                      }`}
                    >
                      <div>{opt.label}</div>
                      <div className="font-mono-tabular mt-0.5 text-[#6B1D2F] dark:text-[#EAB344]">
                        {formatINR(opt.pricePaise)}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {modifierProduct.modifiers.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#6B5D57]">Optional Add-ons (BOM Linked)</p>
                {modifierProduct.modifiers.map((mod) => {
                  const active = selectedMods.some((m) => m.id === mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() =>
                        setSelectedMods((prev) =>
                          active ? prev.filter((x) => x.id !== mod.id) : [...prev, mod]
                        )
                      }
                      className={`w-full p-3 rounded-xl border text-left flex justify-between text-sm ${
                        active
                          ? 'border-[#6B1D2F] bg-[#6B1D2F]/10 font-semibold'
                          : 'border-[#E6DDD0] dark:border-[#2E2422]'
                      }`}
                    >
                      <span>
                        {mod.name} ({mod.tamilName})
                      </span>
                      <span className="font-mono-tabular">+{formatINR(mod.pricePaise)}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {(() => {
              const rec = recipes.find((r) => r.id === modifierProduct.recipeId);
              const subLines = rec?.ingredients.filter((l) => l.substitutes && l.substitutes.length > 0) || [];
              if (subLines.length === 0) return null;
              return (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#6B5D57]">Ingredient Substitutions</p>
                  {subLines.map((line) => {
                    const origIng = ingredients.find((i) => i.id === line.ingredientId);
                    return (
                      <div key={line.ingredientId} className="text-xs space-y-1">
                        <label className="block text-[#6B5D57]">
                          Instead of {origIng?.name || line.ingredientId}:
                        </label>
                        <select
                          value={selectedSubs[line.ingredientId] || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedSubs((prev) => {
                              const next = { ...prev };
                              if (!val) delete next[line.ingredientId];
                              else next[line.ingredientId] = val;
                              return next;
                            });
                          }}
                          className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                        >
                          <option value="">Standard ({origIng?.name || line.ingredientId})</option>
                          {line.substitutes!.map((s) => {
                            const subIng = ingredients.find((i) => i.id === s.ingredientId);
                            return (
                              <option key={s.ingredientId} value={s.ingredientId}>
                                {subIng?.name || s.ingredientId} (Ratio ×{s.conversionRatio})
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModifierProduct(null)}
                className="flex-1 py-2.5 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  addToCart(modifierProduct, selectedMods, selectedSize, selectedSubs);
                  setModifierProduct(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-[#6B1D2F] text-white text-sm font-semibold"
              >
                Add to Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Billing Completion & WhatsApp Receipt Modal */}
      {completedSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <div className="max-w-2xl w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-5 my-8">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-7 h-7 text-[#1E4D3B]" />
                <div>
                  <h3 className="text-lg font-bold">
                    Sale Completed · {completedSale.billNumber}
                  </h3>
                  <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                    Total {formatINR(completedSale.totalPaise)} · {completedSale.paymentMethod}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono-tabular px-2.5 py-1 rounded bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
                WhatsApp: {whatsappConfig.enabled ? 'ENABLED' : 'DISABLED BY DEFAULT'}
              </span>
            </div>

            {/* Customer Mobile & Consent for Optional WhatsApp Receipt */}
            <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    Customer Mobile (Optional · Auto +91)
                  </label>
                  <input
                    value={customerPhoneInput}
                    onChange={(e) => setCustomerPhoneInput(e.target.value)}
                    placeholder="e.g. 9842211001"
                    className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-3 py-2 text-sm font-mono-tabular"
                  />
                  <div className="flex gap-1.5 mt-1.5 flex-wrap">
                    {customers.slice(0, 2).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCustomerPhoneInput(c.phone);
                          setConsentChecked(c.whatsappConsent);
                        }}
                        className="text-[11px] underline text-[#6B1D2F] dark:text-[#EAB344]"
                      >
                        {c.name} ({c.phone})
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Receipt Language</label>
                    <select
                      value={receiptLang}
                      onChange={(e) => setReceiptLang(e.target.value as ReceiptLanguage)}
                      className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-2 text-xs"
                    >
                      <option value="ta">தமிழ் (Tamil)</option>
                      <option value="bilingual">Bilingual (தமிழ் + EN)</option>
                      <option value="en">English</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">WhatsApp Format</label>
                    <select
                      value={waFormat}
                      onChange={(e) =>
                        setWaFormat(e.target.value as 'TEXT' | 'PDF' | 'LINK' | 'TEMPLATE')
                      }
                      className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-2 text-xs"
                    >
                      <option value="TEXT">Formatted Text</option>
                      <option value="TEMPLATE">Utility Template</option>
                      <option value="LINK">Digital Receipt Link</option>
                      <option value="PDF">PDF Document</option>
                    </select>
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="rounded border-[#6B1D2F]"
                />
                <span>
                  Customer gave explicit consent to receive this POS receipt on WhatsApp (Meta Compliance).
                </span>
              </label>
            </div>

            {/* Customer Bill QR Code & Live Receipt Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#FAF6F0] dark:bg-[#141010] border border-[#E6DDD0] dark:border-[#2E2422] flex flex-col items-center justify-center text-center space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#6B5D57]">Customer Bill QR Code</h4>
                {billQrUrl ? (
                  <img src={billQrUrl} alt="Bill QR Code" className="w-36 h-36 rounded-lg border bg-white p-1 shadow-sm" />
                ) : (
                  <div className="w-36 h-36 flex items-center justify-center text-xs text-gray-400">Generating QR...</div>
                )}
                <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2]">
                  Scan for instant digital bill, loyalty & quick checkout.
                </p>
              </div>

              <pre className="p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#141010] border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-mono-tabular whitespace-pre-wrap max-h-48 overflow-y-auto">
                {formatWhatsAppReceiptText(completedSale, receiptLang)}
              </pre>
            </div>

            {waResult && (
              <div className="p-3 rounded-lg bg-white dark:bg-[#261E1D] border border-[#D99B26]/50 text-xs">
                <span className="font-semibold">WhatsApp Status: {waResult.status}</span> —{' '}
                <span>{waResult.detail}</span>
              </div>
            )}

            {/* Exact 5 Receipt Actions */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                onClick={() => handlePrintReceipt(completedSale)}
                className="py-2.5 px-3 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Printer className="w-4 h-4" /> Print Receipt
              </button>
              <button
                onClick={() => handleDownloadPdf(completedSale)}
                className="py-2.5 px-3 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" /> Download PDF
              </button>
              <button
                onClick={() => handleSendWhatsApp(false)}
                className="py-2.5 px-3 rounded-xl bg-[#1E4D3B] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <MessageSquare className="w-4 h-4" /> Send WhatsApp
              </button>
              <button
                onClick={() => handleSendWhatsApp(true)}
                className="sm:col-span-2 py-2.5 px-3 rounded-xl bg-[#6B1D2F] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Printer className="w-4 h-4" /> Print & Send WhatsApp Receipt
              </button>
              <button
                onClick={() => setCompletedSale(null)}
                className="py-2.5 px-3 rounded-xl bg-[#F3ECE1] dark:bg-[#261E1D] text-xs font-semibold"
              >
                Skip / Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Returns & Refunds Modal */}
      {showRefundModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <div className="max-w-lg w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">POS Returns & Refunds (Stock + GL Reversal)</h3>
              <button type="button" onClick={() => setShowRefundModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleProcessRefund} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#6B5D57] mb-1">Select Paid Bill</label>
                <select
                  value={refundSaleId}
                  onChange={(e) => { setRefundSaleId(e.target.value); setUnpreparedConfirmed(false); }}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 font-mono-tabular"
                >
                  {refundableSales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.billNumber} · {formatINR(s.totalPaise)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#6B5D57] mb-1">Refund Mode</label>
                <div className="grid grid-cols-4 gap-2">
                  {(['UPI', 'CASH', 'CARD', 'ONLINE'] as const).map((rm) => (
                    <button
                      key={rm}
                      type="button"
                      onClick={() => setRefundMethod(rm)}
                      className={`py-2 rounded-lg border font-semibold ${
                        refundMethod === rm
                          ? 'bg-[#6B1D2F] text-white border-[#6B1D2F]'
                          : 'border-[#E6DDD0] dark:border-[#2E2422]'
                      }`}
                    >
                      {rm}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[#6B5D57] mb-1">Reason for Return / Refund</label>
                <input
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="e.g. Guest changed order / beverage temperature"
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2"
                />
              </div>
              {(refundableSales.find((s) => s.id === (refundSaleId || refundableSales[0]?.id))?.kdsStatus === 'NEW') && (
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={unpreparedConfirmed} onChange={(e) => setUnpreparedConfirmed(e.target.checked)} />
                  <span>Confirm preparation never began and ingredients are still usable. Otherwise stock will not be restored.</span>
                </label>
              )}
              {refundStatusMsg && (
                <div className="p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#D99B26]/40 text-xs">
                  {refundStatusMsg}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRefundModal(false)}
                  className="px-4 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422]"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white font-semibold"
                >
                  Process Refund & Post Reversal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Barcode Scanner Modal */}
      {showScanner && (
        <BarcodeScannerModal
          onClose={() => setShowScanner(false)}
          onScanProduct={(product) => {
            handleProductTap(product);
          }}
        />
      )}

      {/* Thermal Printer Config Modal */}
      {showPrinterModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateReceiptPrinterConfig(printerForm);
              setPrinterSavedMsg('Thermal printer profile saved locally.');
            }}
            className="max-w-lg w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Thermal Printer & Receipt Layout</h3>
              <button type="button" onClick={() => setShowPrinterModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#6B5D57] mb-1">Printer Name</label>
                <input
                  value={printerForm.printerName}
                  onChange={(e) => setPrinterForm({ ...printerForm, printerName: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#6B5D57] mb-1">Paper Width</label>
                <select
                  value={printerForm.paperWidthMm}
                  onChange={(e) =>
                    setPrinterForm({
                      ...printerForm,
                      paperWidthMm: (Number(e.target.value) === 58 ? 58 : 80) as 80 | 58,
                    })
                  }
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                >
                  <option value={80}>80mm Standard Thermal</option>
                  <option value={58}>58mm Compact Thermal</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#6B5D57] mb-1">English Header</label>
                <input
                  value={printerForm.headerEnglish}
                  onChange={(e) => setPrinterForm({ ...printerForm, headerEnglish: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#6B5D57] mb-1">Tamil Header</label>
                <input
                  value={printerForm.headerTamil}
                  onChange={(e) => setPrinterForm({ ...printerForm, headerTamil: e.target.value })}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-[#6B5D57] mb-1">GSTIN & Footer Note</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={printerForm.gstin}
                  onChange={(e) => setPrinterForm({ ...printerForm, gstin: e.target.value })}
                  placeholder="GSTIN"
                  className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
                <input
                  value={printerForm.footerNote}
                  onChange={(e) => setPrinterForm({ ...printerForm, footerNote: e.target.value })}
                  placeholder="Footer note"
                  className="rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={printerForm.autoPrintOnSale}
                  onChange={(e) =>
                    setPrinterForm({ ...printerForm, autoPrintOnSale: e.target.checked })
                  }
                />
                <span>Auto-print on sale completion</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={printerForm.kickCashDrawer}
                  onChange={(e) =>
                    setPrinterForm({ ...printerForm, kickCashDrawer: e.target.checked })
                  }
                />
                <span>Kick Cash Drawer on CASH</span>
              </label>
            </div>
            {printerSavedMsg && (
              <p className="text-emerald-700 dark:text-emerald-400 font-semibold">
                {printerSavedMsg}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPrinterModal(false)}
                className="px-4 py-2 rounded-lg border border-[#E6DDD0] dark:border-[#2E2422]"
              >
                Close
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white font-semibold"
              >
                Save Printer Config
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Open Cashier Shift Modal */}
      {showOpenShiftModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#1E4D3B]/10 text-[#1E4D3B] dark:text-[#6EE7B7] flex items-center justify-center">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">Open Cashier Shift</h3>
                  <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                    {activeBranch?.name || 'Valayapatty Outlet'} · {sessionUser?.name || 'Cashier'} ({sessionUser?.role || 'CASHIER'})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOpenShiftModal(false)}
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-[#6B5D57]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57] dark:text-[#B6A9A2] space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-[#1E4D3B] dark:text-[#6EE7B7]">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>SOP Cash Management & Drawer Control</span>
              </div>
              <p>
                Physically count and verify the opening cash drawer float and petty cash imprest before opening the register. All subsequent bills and physical collections will be tied to this cashier shift session.
              </p>
            </div>

            <form onSubmit={handleOpenShiftSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#6B5D57] dark:text-[#B6A9A2] mb-1">
                  Opening Cash Drawer Float (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={100}
                  required
                  value={shiftOpeningCashRupees}
                  onChange={(e) => setShiftOpeningCashRupees(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] font-mono-tabular text-sm font-semibold"
                  placeholder="5000"
                />
                <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                  <span className="text-[11px] text-[#6B5D57]">Presets:</span>
                  {[2000, 3000, 5000, 10000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setShiftOpeningCashRupees(String(amt))}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors ${
                        shiftOpeningCashRupees === String(amt)
                          ? 'border-[#1E4D3B] bg-[#1E4D3B]/10 text-[#1E4D3B] dark:text-[#6EE7B7]'
                          : 'border-[#E6DDD0] dark:border-[#2E2422] hover:bg-[#FAF6F0] dark:hover:bg-[#261E1D]'
                      }`}
                    >
                      ₹{amt.toLocaleString('en-IN')}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6B5D57] dark:text-[#B6A9A2] mb-1">
                  Opening Petty Cash Float (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={shiftOpeningPettyRupees}
                  onChange={(e) => setShiftOpeningPettyRupees(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] font-mono-tabular text-sm font-semibold"
                  placeholder="2000"
                />
                <p className="text-[11px] text-[#6B5D57] dark:text-[#B6A9A2] mt-1">
                  Branch Imprest Target: {formatINR(activeBranch?.pettyCashFloatPaise || 200000)}
                </p>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowOpenShiftModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-[#E6DDD0] dark:border-[#2E2422] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-[#1E4D3B] hover:bg-[#16382b] text-white text-xs font-bold flex items-center gap-2 shadow-md transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Verify Float & Open Shift</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mobile Sticky Cart Summary Bar */}
      {lines.length > 0 && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#1D1716] text-white border-t border-[#D99B26]/40 px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-[#EAB344]" />
            <div>
              <p className="text-xs font-semibold">
                {lines.reduce((s, l) => s + l.qty, 0)} items ·{' '}
                <span className="font-mono-tabular text-[#EAB344]">
                  {formatINR(totals.totalPaise)}
                </span>
              </p>
              <p className="text-[11px] text-white/70">
                {effectiveOrderType === 'DINE_IN_TAKEAWAY'
                  ? 'Dine In + Takeaway'
                  : effectiveOrderType === 'TAKEAWAY'
                  ? 'Takeaway'
                  : 'Dine In'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!isShiftOpen) {
                  setError('Shift check failed: An active cashier shift must be opened before billing.');
                  setShowOpenShiftModal(true);
                  return;
                }
                handleCompleteSale({ forceCash: true, autoPrint: true });
              }}
              disabled={submitting || lines.length === 0}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 ${
                !isShiftOpen ? 'bg-amber-700' : 'bg-[#6B1D2F]'
              }`}
            >
              <Banknote className="w-4 h-4" />
              {!isShiftOpen ? 'Open Shift' : 'Quick Pay'}
            </button>
            <button
              type="button"
              onClick={() =>
                document.getElementById('pos-bill-builder')?.scrollIntoView({ behavior: 'smooth' })
              }
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#1E4D3B] text-white text-xs font-bold"
            >
              Review
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
