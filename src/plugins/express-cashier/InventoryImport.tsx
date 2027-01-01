import {savePurchase} from './purchaseSave';
import {ingredientKey,ownerRoster} from '../../engines/ownerIngredients';
import { inventoryDraftStore, inventoryStep } from './inventoryDraft';
import React, { useEffect, useRef, useState } from 'react';
import { headers, parseInventory, template } from '../../engines/inventoryWorkbook';

const masterTab = '1. Ingredient master';
const purchaseTab = '2. Record purchases';
const empty = () => ({ ingredients: [] as string[][], purchases: [] as string[][] });
const currency = (p: number) => '₹' + (p / 100).toFixed(2);
function download() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([new Uint8Array(template())], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  a.download = 'Paanagam_POS_Import.xlsx';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function InventoryImport({
  run,
  refresh,
  previewOnly = false,
  purchaseOnly = false,
  inbox,
}: {
  previewOnly?: boolean;
  purchaseOnly?: boolean;
  inbox?: () => Promise<any>;
  run: (v?: unknown) => Promise<any>;
  refresh: () => unknown;
}) {
  const [data, set] = useState<any>(),
    [tab, pick] = useState(purchaseOnly ? purchaseTab : masterTab),
    [draft, edit] = useState(empty),
    [preview, show] = useState<any>();
  const [error, warn] = useState(''),
    [busy, lock] = useState(false),
    [message, tell] = useState('');
  const store = useRef<Awaited<ReturnType<typeof inventoryDraftStore>> | undefined>(undefined);
  const [pending,setPending] = useState<string[][]>();
  const [filter,setFilter]=useState('');
  const [purchaseSearch,setPurchaseSearch]=useState('');
  const [recovery, report] = useState('');
  const saving = useRef(false);
  const submitting = useRef(false);
  const revision = useRef(0);
  async function load(restore = false) {
    const d = await run();
    if (d.error) throw Error(d.error);
    const {draftKey, ...inventory} = d;
    if (restore) {
      try {
        const cache = await inventoryDraftStore(draftKey);
        const saved = await cache.read();
        store.current = cache;
        if (saved) {
          edit(saved);
          pick(purchaseOnly ? purchaseTab : previewOnly || saved.ingredients.length ? masterTab : purchaseTab);
          report('Draft restored on this browser. Validate again before posting.');
        }
      } catch {
        report('Draft recovery unavailable. Changes will not survive a refresh.');
      }
    }
    set(inventory);
  }
  useEffect(() => {
    void load(true).catch(() => warn('Could not load owner inventory.'));
    const protect = (e: BeforeUnloadEvent) => {
      if (saving.current) { e.preventDefault(); e.returnValue = true; }
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, []);
  function change(d: ReturnType<typeof empty>) {
    const cache = store.current;
    if (cache) {
      const id = ++revision.current;
      saving.current = true;
      report('Saving draft…');
      void cache.save(d).then(saved => {
        if (saved && id === revision.current)
          report(d.ingredients.length || d.purchases.length ? 'Draft saved on this browser' : 'Draft cleared');
      }).catch(() => {
        if (id === revision.current) report('Draft not saved. Check other tabs and browser storage before refreshing.');
      }).finally(() => { if (id === revision.current) saving.current = false; });
    }
    edit(d);
    show(undefined);
    warn('');
    tell('');
  }
  const roster=React.useMemo(()=>ownerRoster(data?.master??[]),[data]);
  const master = tab === masterTab;
  const active = master ? 'ingredients' : 'purchases';
  const other = master ? 'purchases' : 'ingredients';
  async function submit(confirm?: string) {
    if(submitting.current)return;
    submitting.current=true;
    lock(true);
    warn('');
    tell('');
    try {
      if (confirm && (previewOnly || (purchaseOnly && master))) return;
      const step=inventoryStep(draft, active);
      const result = !master&&!previewOnly&&!confirm ? await savePurchase(run,step) : await run({ draft: step, confirm });
      if (result.error) {
        warn(result.error);
        show(undefined);
        return;
      }
      if (result.posted) {
        setPending(undefined);
        change(inventoryStep(draft, other));
        tell('Saved successfully · ' + result.posted.slice(0, 12));
        if (master && !previewOnly) pick(purchaseTab);
        try { await load(); await refresh(); } catch { warn('Purchase saved. Refresh to view the updated stock and history.'); }
      } else show(result);
    } catch {
      warn('Save could not be verified. Check Purchase history before retrying. Your draft is retained.');
    } finally {
      submitting.current=false;
      lock(false);
    }
  }
  const totals = new Map<string,number>();
  for(const row of draft.purchases){
    const key=row[2]+' · '+row[0];
    totals.set(key,(totals.get(key)??0)+Math.round(Number(row[6])*Number(row[8])*100));
  }
  const review = draft.ingredients.filter((r) => r[3] === 'REVIEW');
  function editor(key: 'ingredients' | 'purchases') {
    const purchase = key === 'purchases',
      rows = draft[key];
    function update(list: string[][]) {
      change({ ...draft, [key]: list });
    }
    return (
      <>
        {rows.map((row, i) =>
          !purchase && row[3] === 'REVIEW' ? null : (
            <fieldset key={i} style={{ minWidth: 0, marginBlock: 12 }}>
              <legend>
                {purchase ? 'Purchase' : 'Ingredient'} · {i + 2}
              </legend>
              <div
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8 }}
              >
                {headers[purchase ? 1 : 0].map((field, j) => {
                  if (!purchase && j >= 4) return null;
                  if (purchase && j === 4) return null;
                  if (purchase && j === 5) return (
                    <label key={field} style={{gridColumn: "1 / -1", minWidth: 0}}>Registered ingredient
                      <input aria-label={`Search ingredient for purchase ${i + 1}`} placeholder="Search ingredients…" value={purchaseSearch} onChange={e=>setPurchaseSearch(e.target.value)} style={{width:"100%",boxSizing:"border-box"}}/>
                      <select style={{width:"100%",boxSizing:"border-box"}} value={data.master.find((m:any) => m.active !== false &&
                        (!row[4] || m.id === row[4]) && ingredientKey(m.name) === ingredientKey(row[5]))?.id || ''}
                        onChange={e => {
                          const item = data.master.find((m:any) => m.id === e.target.value);
                          const next = rows.map(r => [...r]);
                          next[i][4] = item?.id || '';
                          next[i][5] = item?.name || '';
                          next[i][7] = item?.id === 'ing_water' ? 'Can (20 L)' : item?.storageUnit || item?.unit || '';
                          next[i][9] = '';
                          next[i][11] = '';
                          update(next);
                        }}>
                        <option value="">{row[5] || 'Choose ingredient…'}</option>
                        {data.master.filter((m:any) => m.active !== false && (m.id === row[4] || ingredientKey(m.name).includes(ingredientKey(purchaseSearch)))).sort((a:any,b:any)=>String(a.name).localeCompare(String(b.name))).map((m:any) =>
                          <option key={m.id} value={m.id}>{m.name} ({m.storageUnit || m.unit})</option>)}
                      </select>
                    </label>
                  );
                  const options =
                    field === 'payment_method'
                      ? ['CASH', 'UPI', 'BANK', 'CREDIT']
                      : field === 'purchase_unit' && row[4] === 'ing_water'
                        ? ['Can (20 L)', 'l', 'ml']
                        : field === 'status'
                        ? ['NEW', 'EXISTING']
                        : undefined;
                  function write(value: string) {
                    const next = rows.map((r) => [...r]);
                    next[i][j] = value;
                    if (purchase && j === 10)
                      for (const r of next) if (r[0] === row[0] && r[1] === row[1] && r[2] === row[2]) r[j] = value;
                    if (purchase && (j === 6 || j === 8)) next[i][9] = '';
                    update(next);
                  }
                  return (
                    <label key={field}>
                      {field === 'purchase_ref' ? 'Invoice number (optional)' : field.replaceAll('_', ' ')}
                      {options ? (
                        <select value={row[j]} onChange={(e) => write(e.target.value)}>
                          <option value="">Choose…</option>
                          {options.map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          style={{ width: '100%' }}
                          type={field.endsWith('date') ? 'date' : 'text'}
                          readOnly={purchase && j===0 && /^WA-[A-F0-9]{20}$/.test(row[0])}
                          value={row[j]}
                          onChange={(e) => write(e.target.value)}
                          list={
                            field === 'name'
                              ? 'inventoryNames'
                              : field === 'supplier'
                                ? 'vendorNames'
                                : undefined
                          }
                        />
                      )}
                    </label>
                  );
                })}
              </div>
              <button onClick={() => update(rows.filter((_, k) => i !== k))}>Remove row</button>
            </fieldset>
          ),
        )}
        <button
          onClick={() =>
            update([
              ...rows,
              purchase
                ? headers[1].map((_, j) => ([0, 1, 2, 3, 10].includes(j) ? rows.at(-1)?.[j] || '' : ''))
                : ['', '', '', 'NEW', '', ''],
            ])
          }
        >
          + {purchase ? 'Purchase line' : 'Ingredient'}
        </button>
      </>
    );
  }
  return (
    <section>
      <fieldset disabled={busy} style={{ minWidth: 0, border: 0, padding: 0 }}>
        <div className="xc-actions" style={{ flexWrap: 'wrap' }}>
          {[...(purchaseOnly ? [] : [masterTab]), ...(previewOnly ? [] : [purchaseTab,'Suppliers','FIFO Stock','Import History'])].map((t) => (
            <button
              className={tab === t ? "xc-primary" : undefined}
              aria-pressed={tab === t}
              key={t}
              onClick={() => {
                pick(t);
                warn('');
                tell('');
                show(undefined);
              }}
            >
              {t}
            </button>
          ))}
        </div>
        {data && (
          <>
            <datalist id="inventoryNames">
              {data.master.map((m: any) => (
                <option key={m.id}>{m.name}</option>
              ))}
            </datalist>
            <datalist id="vendorNames">
              {data.vendors.map((m: any) => (
                <option key={m.id}>{m.name}</option>
              ))}
            </datalist>
            {message && <p role="status">{message}</p>}
            {recovery && <p role="status">{recovery}</p>}
            {tab === 'Suppliers' && (
              <>
                <p>Enter a new supplier when recording a purchase.</p>
                {data.vendors.map((s: any) => (
                  <p key={s.id}>
                    {s.name} · {s.phone}
                  </p>
                ))}
              </>
            )}
            {tab === 'FIFO Stock' &&
              [...data.lots]
                .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))
                .map((l) => (
                  <p key={l.id}>
                    {l.receivedAt.slice(0, 10)} · {l.ingredientId} · {l.batchCode} · {l.remainingQty}{' '}
                    remaining · {currency(l.remainingInvoiceValuePaise)} · {l.status} {l.expiryDate}
                  </p>
                ))}
            {tab === 'Import History' &&
              [...data.history]
                .sort((a, b) => b.at.localeCompare(a.at))
                .map((h) => (
                  <details key={h.id}>
                    <summary>
                      {h.at} · {currency(h.totalPaise)} · {h.id.slice(0, 12)}
                    </summary>
                    <p>Owner {h.uid}</p>
                    {h.added.map((a: any) => (
                      <p key={a.id}>{a.name}</p>
                    ))}
                    {h.invoices.map((r: any) => (
                      <p key={r.invoiceNumber}>
                        {r.supplier} · {r.invoiceNumber} · {r.payment} · {currency(r.totalPaise)}
                      </p>
                    ))}
                  </details>
                ))}
            {(master || tab === purchaseTab) && (
              <>
                <p>{master ? 'Bulk upload the Ingredients sheet. New items start at zero stock. Existing balances stay unchanged.'
                  : 'Choose registered ingredients or upload the Purchases sheet. Enter actual quantities and rates. Without an invoice, leave the number blank. Lines for the same supplier and date are grouped. For a separate purchase that day, use #2, #3 etc. on each of its lines. Save purchase checks the details and posts FIFO stock and accounting entries in one action.'}</p>
                {master&&!preview&&<details>
                  <summary>Owner ingredient list ({roster.rows.length}) · {roster.rows.filter(r=>r.item).length} linked</summary>
                  <p>Search before adding a new ingredient. Open Edit ingredient rows to enter the storage unit. Enter actual purchase units from the invoice. Approved recipes and posted purchases keep their existing IDs.</p>
                  <input aria-label="Filter owner ingredients" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Ingredient name"/>
                  {roster.rows.filter(r=>ingredientKey(r.name).includes(ingredientKey(filter))).map(({name,item,reason,canDraft,needsDecision})=>{
                    const staged=draft.ingredients.some(r=>ingredientKey(r[1])===ingredientKey(name));
                    return <p key={name}><b>{name}</b> · {item ? item.id+' · '+(item.storageUnit||item.unit) : reason}
                      {item&&<button type="button" onClick={()=>{
                        change({...draft,purchases:[...draft.purchases,['','','','',item.id,item.name,'','','','','','']]});
                        pick(purchaseTab);
                      }}>Add purchase line</button>}
                      {(canDraft||needsDecision)&&<button type="button" disabled={staged} onClick={()=>{
                        if(needsDecision&&!window.confirm(reason+'. Confirm '+name+' is a distinct purchased ingredient before drafting.'))return;
                        change({...draft,ingredients:[...draft.ingredients,['',name,'','NEW','','']]});
                      }}>{staged?'In draft':needsDecision?'Review as distinct item':'Add to draft'}</button>}
                    </p>;
                  })}
                  <p>Retained outside this list · {roster.retained.map(m=>m.name).join(', ')||'None'}</p>
                </details>}
                <details><summary>Excel template and units</summary><p>Leave the {master ? 'Purchases' : 'Ingredients'} sheet empty. Units: g, kg, ml, L or nos.</p>
                {draft[other].length > 0 && <p>{draft[other].length} pending rows in {master ? purchaseTab : masterTab}.</p>}
                <button onClick={download}>Download Excel template</button></details>
                {!preview && <input
                  type="file"
                  accept=".xlsx"
                  aria-label="Upload Excel workbook"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    e.target.value = '';
                    lock(true);
                    try {
                      if (!/\.xlsx$/i.test(f.name) || f.size > 1048576)
                        throw Error('Select an XLSX up to 1 MB');
                      const parsed = parseInventory(new Uint8Array(await f.arrayBuffer()));
                      if (parsed[other].length) throw Error('Use separate workbooks. Leave the ' + other + ' sheet empty.');
                      if (!parsed[active].length) throw Error('No ' + active + ' rows found.');
                      if (draft[active].length &&
                        !window.confirm('Replace only this step’s draft with the uploaded rows?')) return;
                      change({ ...draft, [active]: parsed[active] });
                    } catch (e) {
                      warn(e instanceof Error ? e.message : 'Invalid file');
                    } finally {
                      lock(false);
                    }
                  }}
                />}
                {!master && <p>No GST. CASH
                  uses the sales drawer. BANK and UPI use the business bank account. CREDIT posts to payables.
                </p>}
                {!master && !!totals.size && <section>
                  <strong>Draft total · {currency([...totals.values()].reduce((a,b)=>a+b,0))}</strong>
                  {[...totals].map(([label,value])=><p key={label}>{label} · {currency(value)}</p>)}
                  {draft.purchases.some(r=>!r[10])&&<p>Select payment for each purchase before posting.</p>}
                  {draft.purchases.map((r,i)=>!r[11]&&data.master.some((m:any)=>m.id===r[4]&&m.perishable)?<p key={i}>{r[5]} · expiry required</p>:null)}
                </section>}
                {!master && inbox && <section>
                  <button type="button" disabled={busy} onClick={async()=>{
                    lock(true); warn(''); setPending(undefined);
                    try {
                      const {waDrafts}=await inbox();
                      if(!Array.isArray(waDrafts)) throw Error();
                      setPending(waDrafts.map(d=>d.purchase).filter(r=>Array.isArray(r)&&r.length===12&&r.every((x:unknown)=>typeof x==='string')));
                    } catch { warn('WhatsApp purchases unavailable. Refresh and try again.'); }
                    finally { lock(false); }
                  }}>Refresh WhatsApp purchases</button>
                  {pending?.length===0 && <p>No pending WhatsApp purchases.</p>}
                  {pending?.map(row=><div key={row[0]}>
                    <p>{row[1]} · {row[2]} · {row[5]} · {row[6]} {row[7]} · ₹{row[9]} · {row[10]} · Expiry {row[11]}</p>
                    <button type="button" disabled={busy || !!draft.purchases.length || !!preview} onClick={()=>{
                      if (!data.master.some((m:any)=>m.active!==false && m.id===row[4])) {warn('Ingredient unavailable. Check the master.');return;}
                      change({...draft,purchases:[[...row]]});
                      tell('Review the purchase, supplier and expiry before saving. Keep the WhatsApp reference to prevent duplicates.');
                    }}>Review purchase</button>
                  </div>)}
                </section>}
                {!master && editor('purchases')}
                {master && draft.ingredients.length > 0 && !preview && (
                  <p role="status"><strong>{draft.ingredients.length} draft rows · not posted</strong> · {draft.ingredients.length - review.length} to validate · {review.length} excluded</p>
                )}
                {!preview && draft[active].length > 0 && (
                  <button className="xc-primary" onClick={() => submit()}>
                    {master || previewOnly ? 'Validate and preview' : 'Save purchase'}
                  </button>
                )}
                {preview && (
                  <article>
                    <h3>{master ? 'Review ingredients · ' + preview.added.length + ' new · zero opening stock' : 'Review purchases · ' + currency(preview.totalPaise)}</h3>
                    {master && <>
                      <p>{draft.ingredients.length - preview.added.length - preview.review.length} already registered · {preview.review.length} excluded · No purchase or stock movement</p>
                      <details>
                        <summary>View {preview.added.length} new ingredients</summary>
                        <div style={{maxHeight: '30vh', overflowY: 'auto'}}>
                          {preview.added.map((m: any) => <p key={m.id}>{m.name} · {m.storageUnit}</p>)}
                        </div>
                      </details>
                    </>}
                    {preview.suppliers.map((s: any) => (
                      <p key={s.id}>
                        New supplier · {s.name} {s.phone}
                      </p>
                    ))}
                    {preview.invoices.map((r: any, i: number) => (
                      <section key={i}>
                        <strong>
                          {r.supplier} · {r.invoiceNumber} · {r.invoiceDate} · {r.payment} ·{' '}
                          {currency(r.totalPaise)}
                        </strong>
                        {r.lines.map((l: any) => (
                          <p key={l.ingredientId}>
                            {l.name} · {l.quantity} {l.purchaseUnit} × ₹{l.rate} = {currency(l.netPaise)} ·{' '}
                            {l.qty} {l.storage} · ₹{(l.netPaise/100/l.qty).toFixed(6)} per {l.storage} {l.expiryDate}
                          </p>
                        ))}
                      </section>
                    ))}
                    <button onClick={() => show(undefined)}>Back to draft</button>
                    {!previewOnly && <button className="xc-primary" onClick={() => submit(preview.token)}>
                      {master ? 'Confirm and add ingredients at zero stock' : 'Confirm and record purchases · ' + currency(preview.totalPaise)}
                    </button>}
                  </article>
                )}
                {error && <p role="alert">{error}</p>}
                {master && !!review.length && (
                  <details>
                    <summary>
                      {review.length} excluded for review · edit units and status in Excel to include
                    </summary>
                    {review.map((r, i) => (
                      <span key={i}>{r[1]} · </span>
                    ))}
                  </details>
                )}
                {master && !preview && (
                  <details key={draft.ingredients.length ? 'loaded' : 'empty'}>
                    <summary>{draft.ingredients.length ? 'Edit ingredient rows' : 'Enter ingredients manually'}</summary>
                    {editor('ingredients')}
                  </details>
                )}
                {!preview && draft[active].length > 0 &&
                  <button onClick={() => {
                    if (window.confirm('Clear the draft for this step?')) change(inventoryStep(draft, other));
                  }}>Clear this step</button>}
            {master && <details><summary>Registered ingredients ({data.master.length})</summary>{
              data.master.map((m: any) => (
                <p key={m.id}>
                  {m.name} · {m.storageUnit || m.unit} · {m.id}
                  {m.perishable ? ' · expiry required' : ''}
                </p>
              ))}</details>}

              </>
            )}
          </>
        )}
        {!data && error && <p role="alert">{error}</p>}
      </fieldset>
    </section>
  );
}
