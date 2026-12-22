import {it,expect,vi} from 'vitest';
import {watchPurchases,announcePurchase} from '../plugins/express-cashier/purchaseUpdates';

it('responds to committed receipts, skips drafts and stops background reads on exit',async()=>{
  vi.useFakeTimers();
  const doc=Object.assign(new EventTarget(),{hidden:false});
  vi.stubGlobal('document',doc);
  vi.stubGlobal('window',Object.assign(new EventTarget(),{setInterval,clearInterval}));
  vi.stubGlobal('BroadcastChannel',undefined);
  const change=vi.fn(),read=vi.fn(async()=>{});
  const stop=watchPurchases(change,read);
  try{
    announcePurchase('inventoryImport',{});
    announcePurchase('receive',{id:'old',deduplicated:true});
    expect(change).not.toHaveBeenCalled();
    announcePurchase('inventoryImport',{posted:'invoice'});
    announcePurchase('receive',{id:'receipt'});
    expect(change).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15000);
    expect(read).toHaveBeenCalledTimes(1);
    doc.hidden=true;
    await vi.advanceTimersByTimeAsync(15000);
    expect(read).toHaveBeenCalledTimes(1);
    doc.hidden=false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(change).toHaveBeenCalledTimes(3);
    stop();
    announcePurchase('receive',{id:'after'});
    await vi.advanceTimersByTimeAsync(15000);
    expect(change).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenCalledTimes(1);
  }finally{
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
