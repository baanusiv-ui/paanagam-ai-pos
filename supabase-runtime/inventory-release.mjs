// Inventory-only release. A later owner-approved release must explicitly lift the hold.
export function applyInventoryReleaseHold(env) {
  env.POS_DESKTOP_MANAGEMENT_ENABLED = '0';
  env.POS_PAYTM_ORDERS_ENABLED = '0';
  env.POS_PAYTM_STATUS_ENABLED = '0';
  env.POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED = '0';
  env.POS_WEB_COMMERCIAL_APPROVED = '0';
  env.POS_DESKTOP_COMMERCIAL_APPROVED = '0';
  env.POS_PBOS_EXCHANGE_REHEARSAL = '0';
  env.POS_META_RECEIPTS_ENABLED = '0';
}

export function inventoryReleaseStatus(env) {
  return {
    layout: 'inventory-stages-v1',
    webBilling: env.POS_WEB_COMMERCIAL_APPROVED === '1',
    desktopBilling: env.POS_DESKTOP_COMMERCIAL_APPROVED === '1' && env.POS_DESKTOP_SINGLE_WRITER === '1',
    exchangeWorker: env.POS_PBOS_EXCHANGE_REHEARSAL === '1',
    receiptWorker: env.POS_META_RECEIPTS_ENABLED === '1',
  };
}

const reads = new Set(['state','workspace','openingReadiness','catalogue','stock','movements',
  'menuDisplay','billingMenu','trialPreview','reconcile']);

// Installed before any command handlers. Existing authorization still runs on allowed reads.
// Unknown operations and newly added POST routes default to denied.
export function mountOwnerPreview(app, express) {
  const parse = express.json({limit:'64kb'});
  const deny = res => res.status(409).json({ok:false,code:'OWNER_PREVIEW_ONLY'});
  app.use((req,res,next)=>{
    if (req.method==='GET'||req.method==='HEAD') return next();
    if (req.method!=='POST' || !['/api/candidate/cashier','/api/candidate/finance'].includes(req.path))
      return deny(res);
    return parse(req,res,error=>{
      if(error)return deny(res);
      const {op,input}=req.body??{};
      if(req.path==='/api/candidate/finance')
        return ['list','audit','attachment'].includes(op)?next():deny(res);
      if(['open','hold','checkout'].includes(op))
        return res.status(409).json({ok:false,code:'COMMERCIAL_HOLD'});
      if(reads.has(op)||(op==='physicalStock'&&input==null)||
         (op==='inventoryImport'&&(input==null||Object.keys(input).length===1&&Object.hasOwn(input,'draft'))))
        return next();
      return deny(res);
    });
  });
}
