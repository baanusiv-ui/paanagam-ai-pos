import React, { useState } from 'react';
import { OpeningRegister } from '../express-cashier/OpeningRegister';
import { OutletStaff } from '../express-cashier/OutletStaff';
import { OwnerFinance } from './OwnerFinance';

// Owner setup is independent of commercial shift opening.
export function OwnerHome({ token, logout, expressEnabled }: { token: () => Promise<string | null>; logout: () => void; expressEnabled: boolean }) {
  const [view, setView] = useState<'finance' | 'register' | 'staff'>('finance');
  async function staffCommand(op: string, input?: unknown) {
    if (op !== 'staff') throw Error('Unsupported staff command');
    const t = await token();
    if (!t) throw Error('Session required');
    const response = await fetch('/api/candidate/cashier', {
      method: 'POST', cache: 'no-store', credentials: 'omit',
      headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
      body: JSON.stringify({ op, input })
    });
    if (!response.ok) throw Error('Staff request rejected');
    const body = await response.json();
    if (!body.ok || !Object.hasOwn(body, 'result')) throw Error('No acknowledgement');
    return body.result;
  }
  if (view === 'register' && expressEnabled) return <>
    <OpeningRegister token={token} logout={logout} />
    <button type="button" onClick={() => setView('finance')} style={{ position: 'fixed', top: 8, right: 8, zIndex: 10000, minHeight: 44, padding: '8px 12px', borderRadius: 8, border: '1px solid #6b1d2f', background: '#fff', color: '#6b1d2f' }}>Investments &amp; Expenses</button>
  </>;
  return <>
    <nav aria-label="Owner navigation" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: 12 }}>
      <button type="button" onClick={() => setView('finance')} aria-pressed={view === 'finance'}>Investments &amp; Expenses</button>
      {expressEnabled && <><button type="button" onClick={() => setView('staff')} aria-pressed={view === 'staff'}>Staff Management</button><button type="button" onClick={() => setView('register')}>Open Register</button></>}
    </nav>
    {view === 'staff' && expressEnabled ? <main className="auth"><h1>Staff Management</h1><OutletStaff command={staffCommand}/><button type="button" onClick={logout}>Sign out</button></main> :
      <OwnerFinance token={token} logout={logout} openRegister={expressEnabled ? () => setView('register') : undefined} />}
  </>;
}
