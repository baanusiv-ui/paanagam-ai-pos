import React, { useState } from 'react';
import type { Stock } from './Receiving';

export function StockBalances({stock, ta}: {stock: Stock['stock']; ta: boolean}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const zero = stock.filter(s => s.quantity === 0).length;
  const rows = stock.filter(s =>
    (filter === 'all' || (filter === 'zero' ? s.quantity === 0 : s.quantity > 0)) &&
    s.name.toLowerCase().includes(search.trim().toLowerCase())
  ).sort((a,b) => a.name.localeCompare(b.name));
  const query = ta ? 'பொருளைத் தேடு' : 'Search ingredients';
  return <section className="stock-balances">
    <h3>{ta ? 'கையிருப்பு' : 'Stock on hand'}</h3>
    <p>{ta ? 'பதிவான தொகுதிகள் மட்டும். வரைவு சேர்க்கப்படவில்லை.' :
      'Posted lot balances only. Uploads do not add stock. Expiry and sale eligibility are checked separately.'}</p>
    <div className="stock-tools">
      <input type="search" aria-label={query} placeholder={query} value={search}
        onChange={e => setSearch(e.target.value)}/>
      {[
        ['all', ta ? 'அனைத்தும்' : 'All', stock.length],
        ['positive', ta ? 'இருப்பு உள்ளது' : 'In stock', stock.filter(s=>s.quantity>0).length],
        ['zero', ta ? 'இருப்பு இல்லை' : 'Zero stock', zero]
      ].map(([id,label,count]) => <button key={id} aria-pressed={filter===id}
        onClick={()=>setFilter(String(id))}>{label} ({count})</button>)}
    </div>
    <div className="stock-scroll">
      <table aria-label={ta?'கையிருப்பு':'Stock on hand'}>
        <thead><tr><th>{ta?'பொருள்':'Ingredient'}</th><th>{ta?'அளவு':'Quantity'}</th><th>{ta?'அலகு':'Unit'}</th></tr></thead>
        <tbody>{rows.map(s=><tr key={s.id}>
          <th scope="row">{s.name}</th>
          <td className={s.quantity<=0?'stock-low':''}>{s.quantity.toLocaleString('en-IN',{maximumFractionDigits:6})}</td>
          <td>{s.unit}</td>
        </tr>)}</tbody>
      </table>
      {!rows.length && <p role="status">{ta?'பொருட்கள் இல்லை':'No ingredients to display.'}</p>}
    </div>
  </section>;
}
