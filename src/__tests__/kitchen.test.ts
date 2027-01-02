import { expect, it } from 'vitest';
import type { Sale } from '../types/domain';
import { advanceTicket, kitchenQueue } from '../utils/kitchen';

const sale = { kdsStatus:'NEW', paymentStatus:'PAID', createdAt:'2026-12-31T19:00:00Z',
  items:[{department:'BAKERY'},{department:'KITCHEN'}] } as Sale;
it('advances a whole bill once per stage and removes served orders',()=>{
  const prep = advanceTicket(sale,'NEW');
  expect(prep.kdsStatus).toBe('PREPARING');
  expect(advanceTicket(prep,'NEW')).toBe(prep);
  const ready = advanceTicket(prep,'PREPARING');
  expect(ready.kdsStatus).toBe('READY');
  const done = advanceTicket(ready,'READY');
  expect(done.kdsStatus).toBe('SERVED');
  expect(kitchenQueue([done],'2027-01-01','ALL')).toEqual([]);
});
it('uses IST and retains mixed bills at each relevant station',()=>{
  for(const station of ['BAKERY','KITCHEN','ALL'])
    expect(kitchenQueue([sale],'2027-01-01',station)).toEqual([sale]);
  expect(kitchenQueue([sale],'2026-12-31','ALL')).toEqual([]);
  expect(kitchenQueue([sale],'2027-01-01','BEVERAGE')).toEqual([]);
});
it('does not resurrect cancelled or refunded orders',()=>{
  for(const order of [{...sale,kdsStatus:'CANCELLED'},{...sale,paymentStatus:'REFUNDED'}] as Sale[]){
    expect(advanceTicket(order,'NEW')).toBe(order);
    expect(kitchenQueue([order],'2027-01-01','ALL')).toEqual([]);
  }
});
