import React, { useState } from 'react';
import { OpeningRegister } from '../express-cashier/OpeningRegister';
import { OwnerFinance } from './OwnerFinance';

// Owner landing: finance works on its own; the register is opened only on request.
export function OwnerHome({ token, logout, expressEnabled }: { token: () => Promise<string | null>; logout: () => void; expressEnabled: boolean }) {
  const [view, setView] = useState<'finance' | 'register'>('finance');
  if (view === 'register' && expressEnabled) return <>
    <OpeningRegister token={token} logout={logout} />
    <button type="button" onClick={() => setView('finance')} style={{ position: 'fixed', top: 8, right: 8, zIndex: 10000, minHeight: 44, padding: '8px 12px', borderRadius: 8, border: '1px solid #6b1d2f', background: '#fff', color: '#6b1d2f' }}>Investments &amp; Expenses</button>
  </>;
  return <OwnerFinance token={token} logout={logout} openRegister={expressEnabled ? () => setView('register') : undefined} />;
}
