import React, { useState } from 'react';
import { OpeningRegister } from '../express-cashier/OpeningRegister';
import { OwnerFinance } from './OwnerFinance';

// Owner setup is independent of commercial shift opening.
export function OwnerHome({ token, logout, expressEnabled, manager=false }: { manager?:boolean; token: () => Promise<string | null>; logout: () => void; expressEnabled: boolean }) {
  const [view, setView] = useState<'finance' | 'register' | 'dashboard'>(expressEnabled ? 'dashboard' : 'finance');
  const home=()=>setView('dashboard');
  if(view==='finance'&&!manager)return <>
    {expressEnabled&&<button onClick={home}>Back to dashboard</button>}
    <OwnerFinance token={token} logout={logout} openRegister={expressEnabled?home:undefined}/>
  </>;
  return <OpeningRegister key={view} token={token} logout={logout} workspace={view==='dashboard'}
    register={()=>setView('register')} back={view==='register'?home:undefined}
    openExpenses={manager?undefined:()=>setView('finance')}/>;
}
