import React, { useEffect, useState } from 'react';
import type { Sale } from '../types/domain';
import { useBusinessOS } from '../store/BusinessOSContext';
import { kitchenQueue, nextStage } from '../utils/kitchen';
import { istDateKey } from '../utils/navigation';

export function KitchenBoard({ records }: { records: Sale[] }) {
  const { advanceKitchen, language } = useBusinessOS();
  const [station, setStation] = useState('ALL');
  const [now, setNow] = useState(Date.now);
  const [date, setDate] = useState('');
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const today = istDateKey(new Date(now).toISOString());
  const queue = kitchenQueue(records, date || today, station);
  return <section className="space-y-4">
    <div className="flex flex-wrap gap-3 items-center">
      <strong>{language === 'ta' ? 'சமையலறை' : 'Kitchen'} ({queue.length})</strong>
      <select className="border rounded-lg p-2 bg-transparent" aria-label="Station" value={station} onChange={e=>setStation(e.target.value)}>
        <option value="ALL">All stations</option>
        <option value="BEVERAGE">Beverage</option>
        <option value="KITCHEN">Kitchen</option>
        <option value="BAKERY">Bakery</option>
      </select>
      <input type="date" aria-label="Order date in India" value={date || today} max={today} onChange={e=>setDate(e.target.value)} />
      <button onClick={()=>setDate('')}>Today (IST)</button>
    </div>
    <p className="text-sm">Paid orders on this register. Station filters show whole bills. Confirm all stations before advancing a bill.</p>
    {!queue.length && <p role="status">No open tickets for this date and station.</p>}
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {queue.map(s => <article key={s.id} className="rounded-xl border p-4 space-y-3">
        <header className="flex justify-between gap-2"><strong>{s.billNumber}</strong>
          <span>{Math.max(0, Math.floor((now-Date.parse(s.createdAt))/60000))} min · {s.kdsStatus}</span></header>
        <p>{s.branchId} · {s.orderType} {s.tableNumber}</p>
        <ul>{s.items.map((i,index)=><li key={index} className="border-t py-2">
          <strong>{i.qty} × {language === 'ta' && i.tamilName || i.name}</strong> {i.sizeVariant}
          <div className="text-xs">{[i.department,i.orderType,...(i.modifierNames || [])].filter(Boolean).join(' · ')}</div>
        </li>)}</ul>
        <button className="rounded-lg bg-emerald-800 text-white px-4 py-2" onClick={()=>advanceKitchen(s.id,s.kdsStatus)}>
          Mark whole bill {nextStage[s.kdsStatus].toLowerCase()}
        </button>
      </article>)}
    </div>
  </section>;
}
