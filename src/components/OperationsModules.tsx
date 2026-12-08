import React, { useMemo, useState } from 'react';
import { Check, CheckCircle2, Clock, Lock, Plus, RotateCcw, ShieldAlert, Thermometer, XCircle } from 'lucide-react';
import { useBusinessOS } from '../store/BusinessOSContext';
import { sumDenominationsPaise, toCashierShiftView } from '../engines/shiftEngine';
import { DailyExpense, DenominationCount, FoodSafetyChecklistItem, KdsStatus } from '../types/domain';
import { formatINR, formatISTDate, formatISTTime } from '../utils/formatters';
import { canViewFinancialSecrets } from '../utils/rbac';
import { DocumentScannerButton } from './DocumentScannerModal';

export const OrdersKitchenModule: React.FC = () => {
  const {
    sales,
    products,
    activeShift,
    selectedBranchId,
    updateKdsStatus,
    cancelOrRefundSale,
    onlineOrderRequests,
    acceptOnlineOrderRequest,
    rejectOnlineOrderRequest,
    returnRefunds,
    foodSafetyChecklists,
    submitFoodSafetyChecklist,
  } = useBusinessOS();

  const branchId = selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId;

  const [subTab, setSubTab] = useState<'kds' | 'online' | 'refunds' | 'safety'>('kds');
  const [dept, setDept] = useState<'ALL' | 'BEVERAGE' | 'KITCHEN' | 'BAKERY'>('ALL');
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null);
  const [onlineMsg, setOnlineMsg] = useState('');

  // Food Safety Form State
  const [chillerTemp, setChillerTemp] = useState('');
  const [freezerTemp, setFreezerTemp] = useState('');
  const [milkBoilTemp, setMilkBoilTemp] = useState('');
  const [allergenVerified, setAllergenVerified] = useState(false);
  const [safetyMsg, setSafetyMsg] = useState('');

  const activeTickets = useMemo(() => {
    return sales.filter((s) => {
      if (dept === 'ALL') return true;
      return s.items.some((i) => i.department === dept);
    });
  }, [sales, dept]);

  const pendingOnlineCount = onlineOrderRequests.filter((o) => o.status === 'PENDING_REVIEW').length;

  const nextStatus = (curr: KdsStatus): KdsStatus | null => {
    if (curr === 'NEW') return 'PREPARING';
    if (curr === 'PREPARING') return 'READY';
    if (curr === 'READY') return 'SERVED';
    return null;
  };

  const handleConfirmCancel = async (saleId: string) => {
    const reason = cancelReason.trim() || 'Guest cancelled order';
    const res = await cancelOrRefundSale({ saleId, reason });
    if (!res.ok) {
      setCancelFeedback(res.error || 'Could not cancel order.');
      return;
    }
    setCancelFeedback(
      res.actionTaken === 'STOCK_RESTORED'
        ? 'Cancelled BEFORE preparation: BOM stock restored directly to inventory.'
        : 'Cancelled AFTER preparation started: perishable stock recorded under CUSTOMER_RETURNS wastage.'
    );
    setCancellingId(null);
    setCancelReason('');
  };

  const handleSubmitSafety = (e: React.FormEvent) => {
    e.preventDefault();
    const items: FoodSafetyChecklistItem[] = [
      {
        id: 'chk_chiller',
        label: 'Dairy & Milk Chiller Core Temp (0–4°C)',
        category: 'CCP_TEMP',
        checked: true,
        readingValue: chillerTemp,
      },
      {
        id: 'chk_freezer',
        label: 'Deep Freezer Core Temp (-18°C or below)',
        category: 'CCP_TEMP',
        checked: true,
        readingValue: freezerTemp,
      },
      {
        id: 'chk_milk_boil',
        label: 'Aavin Milk Pasteurization Hold (>75°C)',
        category: 'CCP_TEMP',
        checked: true,
        readingValue: milkBoilTemp,
      },
      {
        id: 'chk_allergen',
        label: 'Nut / Dairy / Gluten Allergen Cross-Contact Check',
        category: 'ALLERGEN',
        checked: allergenVerified,
        readingValue: allergenVerified ? 'VERIFIED' : 'ATTENTION',
      },
    ];
    submitFoodSafetyChecklist({
      branchId,
      date: formatISTDate(new Date().toISOString()),
      shiftId: activeShift?.id || 'shift_current',
      items,
    });
    setSafetyMsg('FSSAI Critical Control Point (CCP) food safety log recorded.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Orders & Kitchen Display System (KDS)</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Department KDS tickets · Website/WhatsApp Online Orders Inbox · Returns & Refunds · FSSAI CCP Checklists
          </p>
        </div>
        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
          {(
            [
              { id: 'kds', label: 'Live KDS' },
              { id: 'online', label: `Online Orders (${pendingOnlineCount})` },
              { id: 'refunds', label: `Refunds Ledger (${returnRefunds.length})` },
              { id: 'safety', label: `Food Safety (${foodSafetyChecklists.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                subTab === t.id
                  ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm'
                  : ''
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'kds' && (
        <>
          <div className="flex justify-end">
            <div className="flex gap-1 p-1 rounded-lg bg-[#F3ECE1] dark:bg-[#261E1D]">
              {(['ALL', 'BEVERAGE', 'KITCHEN', 'BAKERY'] as const).map((d) => (
                <button
                  key={d}
                  onClick={() => setDept(d)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                    dept === d ? 'bg-white dark:bg-[#1D1716] text-[#6B1D2F] dark:text-[#EAB344] shadow-sm' : ''
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          {cancelFeedback && (
            <div className="p-3 rounded-xl bg-white dark:bg-[#1D1716] border border-[#D99B26]/50 text-xs flex items-center justify-between gap-2">
              <span>{cancelFeedback}</span>
              <button
                type="button"
                onClick={() => setCancelFeedback(null)}
                className="text-[11px] underline text-[#6B1D2F] dark:text-[#EAB344]"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {activeTickets.map((ticket) => {
              const nxt = nextStatus(ticket.kdsStatus);
              const isCancelled =
                ticket.kdsStatus === 'CANCELLED' || ticket.paymentStatus === 'REFUNDED';
              const isCancellingThis = cancellingId === ticket.id;
              return (
                <div
                  key={ticket.id}
                  className={`p-4 rounded-xl bg-white dark:bg-[#1D1716] border flex flex-col justify-between space-y-3 ${
                    isCancelled
                      ? 'border-red-300 dark:border-red-900/60 opacity-80'
                      : 'border-[#E6DDD0] dark:border-[#2E2422]'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono-tabular font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                        {ticket.billNumber}
                      </span>
                      <span className="flex items-center gap-1 text-[#6B5D57]">
                        <Clock className="w-3.5 h-3.5" />
                        {formatISTTime(ticket.createdAt)}
                      </span>
                    </div>
                    <div className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                      {ticket.orderType === 'DINE_IN_TAKEAWAY'
                        ? 'Dine In + Takeaway'
                        : ticket.orderType === 'DINE_IN'
                        ? 'Dine In'
                        : ticket.orderType === 'TAKEAWAY'
                        ? 'Takeaway'
                        : ticket.orderType}{' '}
                      {ticket.tableNumber ? `· Table ${ticket.tableNumber}` : ''} ·{' '}
                      <span className="font-semibold text-[#231917] dark:text-[#F7F1E8]">
                        {ticket.kdsStatus}
                      </span>
                    </div>
                    {ticket.stockReversalApplied && (
                      <div className="text-[11px] font-medium text-[#6B1D2F] dark:text-[#EAB344] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-1.5 rounded-lg">
                        {ticket.stockReversalApplied === 'STOCK_RESTORED'
                          ? 'Cancelled before prep: Stock restored'
                          : 'Cancelled after prep: CUSTOMER_RETURNS wastage logged'}
                        {ticket.cancellationReason ? ` (${ticket.cancellationReason})` : ''}
                      </div>
                    )}
                    <ul className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422] text-sm pt-1">
                      {ticket.items.map((item, idx) => (
                        <li key={idx} className="py-1.5 flex justify-between gap-2">
                          <span>
                            {item.qty}× {item.name}
                            {item.orderType && (
                              <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FAF6F0] dark:bg-[#261E1D] text-[#6B5D57]">
                                {item.orderType === 'TAKEAWAY' ? 'Takeaway' : 'Dine In'}
                              </span>
                            )}
                          </span>
                          <span className="text-xs text-[#6B5D57]">{item.department}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {!isCancelled && (
                    <div className="space-y-2 pt-1">
                      {nxt && (
                        <button
                          onClick={() => updateKdsStatus(ticket.id, nxt)}
                          className="w-full py-2 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold hover:opacity-90"
                        >
                          Mark as {nxt}
                        </button>
                      )}

                      {isCancellingThis ? (
                        <div className="p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2 text-xs">
                          <p className="text-[11px] text-[#6B5D57]">
                            {ticket.kdsStatus === 'NEW'
                              ? 'Pre-prep state (NEW): BOM ingredients will be restored to stock.'
                              : `Prep state (${ticket.kdsStatus}): Perishables will log as CUSTOMER_RETURNS wastage.`}
                          </p>
                          <input
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            placeholder="Cancellation reason..."
                            className="w-full rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2 py-1.5 text-xs"
                          />
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleConfirmCancel(ticket.id)}
                              className="flex-1 py-1.5 rounded bg-red-700 text-white font-semibold text-[11px]"
                            >
                              Confirm Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCancellingId(null);
                                setCancelReason('');
                              }}
                              className="px-2.5 py-1.5 rounded border border-[#E6DDD0] dark:border-[#2E2422] text-[11px]"
                            >
                              Back
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setCancellingId(ticket.id);
                            setCancelReason('');
                          }}
                          className="w-full py-1.5 rounded-lg border border-red-300 dark:border-red-900/60 text-red-700 dark:text-red-400 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/20"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Cancel / Reverse Stock
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {subTab === 'online' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
              Orders staged via <strong>Paanagam Intelligence Central Hub</strong> (Website & WhatsApp Bot). Accepting posts POS sale, FIFO consumption, and KDS ticket.
            </p>
          </div>
          {onlineMsg && (
            <div className="p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#D99B26]/40 text-xs">
              {onlineMsg}
            </div>
          )}
          {onlineOrderRequests.length === 0 ? (
            <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] text-xs text-[#6B5D57]">
              No incoming website or WhatsApp orders awaiting review.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {onlineOrderRequests.map((ord) => (
              <div
                key={ord.id}
                className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-2.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular font-bold text-[#6B1D2F] dark:text-[#EAB344]">
                    {ord.externalOrderId} · {ord.channel}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                      ord.status === 'PENDING_REVIEW'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                        : ord.status === 'ACCEPTED'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                        : 'bg-red-500/15 text-red-600'
                    }`}
                  >
                    {ord.status}
                  </span>
                </div>
                <p className="font-semibold">
                  {ord.customerName} ({ord.customerPhone}) · {ord.orderType}
                </p>
                <ul className="space-y-1 text-[#6B5D57] dark:text-[#B6A9A2]">
                  {ord.items.map((it, idx) => (
                    <li key={idx} className="flex justify-between font-mono-tabular">
                      <span>
                        {it.qty}× {it.name}
                      </span>
                      <span>{formatINR(it.pricePaise * it.qty)}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between pt-2 border-t border-[#E6DDD0]/60 dark:border-[#2E2422]">
                  <span className="font-mono-tabular font-bold">Total: {formatINR(ord.totalPaise)}</span>
                  {ord.status === 'PENDING_REVIEW' && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const res = rejectOnlineOrderRequest(ord.id, 'Kitchen busy / item unavailable');
                          setOnlineMsg(res.ok ? `Rejected ${ord.externalOrderId}.` : res.error || 'Error');
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-red-300 text-red-600 flex items-center gap-1 font-semibold"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await acceptOnlineOrderRequest(ord.id);
                          setOnlineMsg(
                            res.ok
                              ? `Accepted ${ord.externalOrderId} -> POS Bill ${res.sale?.billNumber}`
                              : res.error || 'Could not accept order.'
                          );
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#1E4D3B] text-white flex items-center gap-1 font-semibold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Accept & Send to KDS
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'refunds' && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
          <h3 className="text-sm font-bold">Returns & Refunds Ledger</h3>
          {returnRefunds.length === 0 ? (
            <p className="text-xs text-[#6B5D57]">No refunds recorded yet. Process returns from POS Billing or cancel a ticket from Live KDS.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                    <th className="py-2">Bill #</th>
                    <th className="py-2">Refund Method</th>
                    <th className="py-2 text-right">Amount</th>
                    <th className="py-2">Stock Action</th>
                    <th className="py-2">Reason</th>
                    <th className="py-2">Processed By</th>
                    <th className="py-2">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
                  {returnRefunds.map((rr) => (
                    <tr key={rr.id}>
                      <td className="py-2 font-mono-tabular font-semibold">{rr.billNumber}</td>
                      <td className="py-2">{rr.refundMethod}</td>
                      <td className="py-2 text-right font-mono-tabular">{formatINR(rr.amountPaise)}</td>
                      <td className="py-2 font-mono-tabular">{rr.stockAction}</td>
                      <td className="py-2">{rr.reason}</td>
                      <td className="py-2">{rr.processedByName}</td>
                      <td className="py-2 font-mono-tabular">{formatISTTime(rr.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {subTab === 'safety' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSubmitSafety}
            className="lg:col-span-5 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs"
          >
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Thermometer className="w-4 h-4 text-[#6B1D2F] dark:text-[#EAB344]" />
              Record FSSAI Food Safety CCP Log
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[#6B5D57] mb-1">Milk Chiller Temp</label>
                <input
                  value={chillerTemp}
                  onChange={(e) => setChillerTemp(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[#6B5D57] mb-1">Freezer Temp</label>
                <input
                  value={freezerTemp}
                  onChange={(e) => setFreezerTemp(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
                />
              </div>
            </div>
            <div>
              <label className="block text-[#6B5D57] mb-1">Aavin Milk Boil Hold Temp</label>
              <input
                value={milkBoilTemp}
                onChange={(e) => setMilkBoilTemp(e.target.value)}
                className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 font-mono-tabular"
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allergenVerified}
                onChange={(e) => setAllergenVerified(e.target.checked)}
              />
              <span>Allergen separation & nut/dairy sanitization verified</span>
            </label>
            {safetyMsg && <p className="text-emerald-700 dark:text-emerald-400 font-semibold">{safetyMsg}</p>}
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#1E4D3B] text-white font-semibold"
            >
              Submit Food Safety Log
            </button>
          </form>

          <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3 text-xs">
            <h3 className="text-sm font-bold">Recorded Food Safety Checklists</h3>
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {foodSafetyChecklists.map((fs) => (
                <div
                  key={fs.id}
                  className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422] space-y-1.5"
                >
                  <div className="flex justify-between font-semibold">
                    <span>
                      {fs.date} · By {fs.completedBy}
                    </span>
                    <span className="font-mono-tabular text-[#6B5D57]">
                      {formatISTTime(fs.completedAt)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                    {fs.items.map((it) => (
                      <div key={it.id} className="flex justify-between">
                        <span>{it.label}</span>
                        <span className="font-mono-tabular font-semibold">{it.readingValue}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const ShiftCashModule: React.FC = () => {
  const {
    sessionUser,
    activeShift,
    shifts,
    branches,
    submitBlindShiftClose,
    openNewShift,
  } = useBusinessOS();

  const [denom, setDenom] = useState<DenominationCount>({
    500: 0,
    200: 0,
    100: 0,
    50: 0,
    20: 0,
    10: 0,
    coinsPaise: 0,
  });
  const [pettyCountRupees, setPettyCountRupees] = useState('');
  const [closeOutcome, setCloseOutcome] = useState<{
    cashVariancePaise: number;
    pettyCashVariancePaise: number;
    replenishmentPaise: number;
    pendingReplenishmentPaise: number;
  } | null>(null);
  const [error, setError] = useState('');

  const isCashier = sessionUser?.role === 'CASHIER';
  const canSeeExpected = sessionUser ? canViewFinancialSecrets(sessionUser.role) : false;
  const activeBranch = branches.find((b) => b.id === activeShift?.branchId) || branches[0];
  const countedSalesPaise = sumDenominationsPaise(denom);

  const handleClose = () => {
    setError('');
    const pettyPaise = Math.round((Number(pettyCountRupees) || 0) * 100);
    const res = submitBlindShiftClose({
      denominations: denom,
      countedPettyCashPaise: pettyPaise,
    });
    if (!res.ok) {
      setError(res.error || 'Failed to close shift.');
      return;
    }
    setCloseOutcome({
      cashVariancePaise: res.cashVariancePaise ?? 0,
      pettyCashVariancePaise: res.pettyCashVariancePaise ?? 0,
      replenishmentPaise: res.replenishmentPaise ?? 0,
      pendingReplenishmentPaise: res.pendingReplenishmentPaise ?? 0,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Blind Shift & Cash Management</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Blind physical denomination counting · Fixed imprest reconciliation · Audited shift lock
          </p>
        </div>
        {(!activeShift || activeShift.status === 'CLOSED') && (
          <button
            onClick={() => openNewShift(500000, activeBranch.pettyCashFloatPaise)}
            className="px-4 py-2 rounded-lg bg-[#1E4D3B] text-white text-xs font-semibold"
          >
            Open New Shift (₹5,000 Drawer + {formatINR(activeBranch.pettyCashFloatPaise)} Petty)
          </button>
        )}
      </div>

      {isCashier && (
        <div className="p-3.5 rounded-xl bg-[#6B1D2F]/10 border border-[#6B1D2F]/30 flex items-center gap-2.5 text-xs text-[#6B1D2F] dark:text-[#EAB344]">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            Blind Closing Active: Expected drawer cash, expected petty cash, and total shift sales are hidden. Only your post-closing cash and petty cash variances will be displayed.
          </span>
        </div>
      )}

      {activeShift && activeShift.status === 'OPEN' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4">
            <h2 className="text-base font-semibold">1. Physical Sales Cash Denomination Count</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {([500, 200, 100, 50, 20, 10] as const).map((note) => (
                <div key={note} className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
                  <label className="block text-xs text-[#6B5D57] mb-1 font-mono-tabular">
                    ₹{note} Notes
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={denom[note]}
                    onChange={(e) =>
                      setDenom((prev) => ({
                        ...prev,
                        [note]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 text-sm font-mono-tabular"
                  />
                </div>
              ))}
              <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D] border border-[#E6DDD0] dark:border-[#2E2422]">
                <label className="block text-xs text-[#6B5D57] mb-1">Coins (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={denom.coinsPaise / 100}
                  onChange={(e) =>
                    setDenom((prev) => ({
                      ...prev,
                      coinsPaise: Math.max(0, Math.round((Number(e.target.value) || 0) * 100)),
                    }))
                  }
                  className="w-full rounded border border-[#E6DDD0] dark:border-[#2E2422] bg-white dark:bg-[#1D1716] px-2.5 py-1.5 text-sm font-mono-tabular"
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-[#E6DDD0] dark:border-[#2E2422]">
              <span className="text-sm font-medium">Counted Physical Sales Cash</span>
              <span className="text-lg font-bold font-mono-tabular">{formatINR(countedSalesPaise)}</span>
            </div>
          </div>

          <div className="lg:col-span-5 p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-4 flex flex-col justify-between">
            <div className="space-y-4">
              <h2 className="text-base font-semibold">2. Physical Petty Cash Count & Submit</h2>
              <div>
                <label className="block text-xs text-[#6B5D57] mb-1">
                  Physical Petty Cash Remaining (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  value={pettyCountRupees}
                  onChange={(e) => setPettyCountRupees(e.target.value)}
                  className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-3 py-2 text-sm font-mono-tabular"
                />
              </div>
              <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
                Submitting locks your declared counts, posts eligible petty cash vouchers to Daily Expenses, and computes imprest replenishment.
              </p>
              {error && <p className="text-xs text-red-600">{error}</p>}
            </div>

            <button
              onClick={handleClose}
              className="w-full py-3 rounded-xl bg-[#6B1D2F] text-white text-sm font-semibold hover:opacity-95"
            >
              Lock Counts & Close Shift (Blind)
            </button>
          </div>
        </div>
      )}

      {closeOutcome && (
        <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#1E4D3B] space-y-3">
          <h3 className="text-base font-bold text-[#1E4D3B] dark:text-[#6EE7B7]">
            Shift Closed — Variance Result
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
              <p className="text-xs text-[#6B5D57]">Sales Cash Variance</p>
              <p className="font-mono-tabular font-bold text-lg mt-0.5">
                {formatINR(closeOutcome.cashVariancePaise)}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
              <p className="text-xs text-[#6B5D57]">Petty Cash Variance</p>
              <p className="font-mono-tabular font-bold text-lg mt-0.5">
                {formatINR(closeOutcome.pettyCashVariancePaise)}
              </p>
            </div>
            {canSeeExpected && (
              <>
                <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                  <p className="text-xs text-[#6B5D57]">Imprest Replenishment</p>
                  <p className="font-mono-tabular font-bold text-lg mt-0.5">
                    {formatINR(closeOutcome.replenishmentPaise)}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#FAF6F0] dark:bg-[#261E1D]">
                  <p className="text-xs text-[#6B5D57]">Pending Replenishment</p>
                  <p className="font-mono-tabular font-bold text-lg mt-0.5">
                    {formatINR(closeOutcome.pendingReplenishmentPaise)}
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Shift Register */}
      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] space-y-3">
        <h3 className="text-sm font-semibold">Shift Closing History</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-[#6B5D57]">
                <th className="py-2">Shift</th>
                <th className="py-2">Cashier</th>
                <th className="py-2">Status</th>
                <th className="py-2 text-right">Cash Variance</th>
                <th className="py-2 text-right">Petty Variance</th>
                {canSeeExpected && <th className="py-2 text-right">Expected Sales Cash</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
              {shifts.map((raw) => {
                const s = isCashier ? toCashierShiftView(raw) : raw;
                return (
                  <tr key={s.id}>
                    <td className="py-2 font-mono-tabular">{s.id}</td>
                    <td className="py-2">{s.cashierName}</td>
                    <td className="py-2 font-semibold">{s.status}</td>
                    <td className="py-2 text-right font-mono-tabular">
                      {s.cashVariancePaise !== undefined ? formatINR(s.cashVariancePaise) : '—'}
                    </td>
                    <td className="py-2 text-right font-mono-tabular">
                      {s.pettyCashVariancePaise !== undefined
                        ? formatINR(s.pettyCashVariancePaise)
                        : '—'}
                    </td>
                    {canSeeExpected && (
                      <td className="py-2 text-right font-mono-tabular">
                        {raw.expectedSalesCashPaise !== undefined
                          ? formatINR(raw.expectedSalesCashPaise)
                          : 'Hidden until closed'}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const PettyCashModule: React.FC = () => {
  const {
    pettyCashExpenses,
    branches,
    selectedBranchId,
    sessionUser,
    addPettyCashExpense,
    approvePettyCashExpense,
  } = useBusinessOS();

  const [category, setCategory] = useState('Fresh Produce & Herbs');
  const [payee, setPayee] = useState('');
  const [description, setDescription] = useState('');
  const [amountRupees, setAmountRupees] = useState('');

  const canApprove = sessionUser ? canViewFinancialSecrets(sessionUser.role) : false;
  const branch =
    branches.find((b) => b.id === (selectedBranchId === 'ALL' ? 'branch_valayapatty' : selectedBranchId)) ||
    branches[0];

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round((Number(amountRupees) || 0) * 100);
    if (!payee.trim() || amt <= 0) return;
    addPettyCashExpense({ category, payee: payee.trim(), description: description.trim(), amountPaise: amt });
    setPayee('');
    setDescription('');
    setAmountRupees('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Fixed Petty Cash Imprest System</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Configured Branch Float: {formatINR(branch.pettyCashFloatPaise)} · Replenishment is an internal cash transfer
          </p>
        </div>
      </div>

      <form
        onSubmit={handleAdd}
        className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
          >
            <option>Fresh Produce & Herbs</option>
            <option>Housekeeping Supplies</option>
            <option>Emergency Repairs</option>
            <option>Local Transport</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Payee</label>
          <input
            value={payee}
            onChange={(e) => setPayee(e.target.value)}
            placeholder="Vendor name"
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Description</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Items / purpose"
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Amount (₹)</label>
          <input
            type="number"
            min={1}
            value={amountRupees}
            onChange={(e) => setAmountRupees(e.target.value)}
            placeholder="250"
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs font-mono-tabular"
          />
        </div>
        <button
          type="submit"
          className="py-2 px-4 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" /> Record Voucher
        </button>
      </form>

      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
              <th className="py-2">Voucher</th>
              <th className="py-2">Category & Description</th>
              <th className="py-2">Payee</th>
              <th className="py-2 text-right">Amount</th>
              <th className="py-2">Approval</th>
              <th className="py-2">Daily Expense Sync</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {pettyCashExpenses.map((pc) => (
              <tr key={pc.id}>
                <td className="py-2.5 font-mono-tabular text-xs font-semibold">{pc.voucherNumber}</td>
                <td className="py-2.5">
                  <div className="font-medium text-xs">{pc.category}</div>
                  <div className="text-xs text-[#6B5D57]">{pc.description}</div>
                </td>
                <td className="py-2.5 text-xs">{pc.payee}</td>
                <td className="py-2.5 text-right font-mono-tabular font-semibold">
                  {formatINR(pc.amountPaise)}
                </td>
                <td className="py-2.5 text-xs">
                  {pc.approvalStatus === 'PENDING' && canApprove ? (
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => approvePettyCashExpense(pc.id, 'APPROVED')}
                        className="px-2 py-1 rounded bg-[#1E4D3B] text-white text-[11px] flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" /> Approve
                      </button>
                      <button
                        onClick={() => approvePettyCashExpense(pc.id, 'REJECTED')}
                        className="px-2 py-1 rounded bg-red-600 text-white text-[11px]"
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <span className="font-semibold">{pc.approvalStatus}</span>
                  )}
                </td>
                <td className="py-2.5 text-xs">
                  {pc.postedToDailyExpense ? 'Posted (No Duplicates)' : 'Pending Shift Close'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const DailyExpensesModule: React.FC = () => {
  const { sessionUser, dailyExpenses, addDailyExpense } = useBusinessOS();
  const canEdit = sessionUser?.role !== 'AUDITOR';
  const [category, setCategory] = useState<DailyExpense['category']>('ELECTRICITY');
  const [payee, setPayee] = useState('');
  const [description, setDescription] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [scanNotice, setScanNotice] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round((Number(amountRupees) || 0) * 100);
    if (!payee.trim() || amt <= 0) return;
    addDailyExpense({ category, payee: payee.trim(), description: description.trim(), amountPaise: amt });
    setPayee('');
    setDescription('');
    setAmountRupees('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Daily Operating Expenses</h1>
          <p className="text-xs text-[#6B5D57] dark:text-[#B6A9A2]">
            Auto-posts balanced General Ledger entries · Excludes inventory purchases & petty cash replenishment transfers
          </p>
        </div>
        {canEdit && (
          <DocumentScannerButton
            defaultType="EXPENSE_BILL"
            buttonLabel="Scan Utility / Expense Bill (PDF/Photo)"
            onSuccessNotice={setScanNotice}
          />
        )}
      </div>

      {scanNotice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          {scanNotice}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="p-4 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as DailyExpense['category'])}
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
          >
            <option value="ELECTRICITY">Electricity</option>
            <option value="RENT">Rent</option>
            <option value="SALARIES">Salaries</option>
            <option value="GAS">Commercial LPG</option>
            <option value="HOUSEKEEPING">Housekeeping</option>
            <option value="MARKETING">Marketing</option>
            <option value="REPAIRS">Repairs & Maintenance</option>
            <option value="ADMIN">Admin</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Payee</label>
          <input
            value={payee}
            onChange={(e) => setPayee(e.target.value)}
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Description</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs text-[#6B5D57] mb-1">Amount (₹)</label>
          <input
            type="number"
            min={1}
            value={amountRupees}
            onChange={(e) => setAmountRupees(e.target.value)}
            className="w-full rounded-lg border border-[#E6DDD0] dark:border-[#2E2422] bg-[#FAF6F0] dark:bg-[#261E1D] px-2.5 py-2 text-xs font-mono-tabular"
          />
        </div>
        <button
          type="submit"
          className="py-2 px-4 rounded-lg bg-[#6B1D2F] text-white text-xs font-semibold"
        >
          Post Expense
        </button>
      </form>

      <div className="p-5 rounded-xl bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#E6DDD0] dark:border-[#2E2422] text-left text-xs text-[#6B5D57]">
              <th className="py-2">Category</th>
              <th className="py-2">Description</th>
              <th className="py-2">Payee</th>
              <th className="py-2">Approved By</th>
              <th className="py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6DDD0]/60 dark:divide-[#2E2422]">
            {dailyExpenses.map((e) => (
              <tr key={e.id}>
                <td className="py-2.5 text-xs font-semibold">{e.category}</td>
                <td className="py-2.5 text-xs">{e.description}</td>
                <td className="py-2.5 text-xs">{e.payee}</td>
                <td className="py-2.5 text-xs text-[#6B5D57]">{e.approvedBy}</td>
                <td className="py-2.5 text-right font-mono-tabular font-semibold">
                  {formatINR(e.amountPaise)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
