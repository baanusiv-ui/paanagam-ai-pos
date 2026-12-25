// A release is scoped to this process, outlet and cash channel. Preserve all other holds.
export function cashReleaseRequested(env){
 return env.RENDER==='true'&&env.POS_OWNER_AUTH_POLICY==='google_only'&&
  env.POS_WEB_COMMERCIAL_APPROVED==='1'&&env.POS_CASH_RELEASE==='paanagam:branch_valayapatty:cash-v1'&&
  env.POS_DESKTOP_COMMERCIAL_APPROVED!=='1'&&env.POS_DESKTOP_SINGLE_WRITER!=='1';
}
export function cashOperation(op){
 return ['state','menuDisplay','open','close','hold','retrieve','discard','checkout','reconcile'].includes(op);
}
export function validateCashTender(input){
 if(input?.receiptContact!=null||input?.payments?.length!==1||!Array.isArray(input.payments)||
    input.payments[0]?.method!=='CASH'||!Number.isSafeInteger(input.payments[0].amountPaise)||input.payments[0].amountPaise<=0)
  throw Error('Invalid tender');
}

export function applyInventoryReleaseHold(env) {
  env.POS_DESKTOP_MANAGEMENT_ENABLED = '0';
  env.POS_PAYTM_ORDERS_ENABLED = '0';
  env.POS_PAYTM_STATUS_ENABLED = '0';
  env.POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED = '0';
  env.POS_WEB_COMMERCIAL_APPROVED = '0';
  env.POS_DESKTOP_COMMERCIAL_APPROVED = '0';
  env.POS_PBOS_EXCHANGE_REHEARSAL = '0';
  env.POS_PBOS_LOYALTY_REHEARSAL = '0';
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

export function isDirectPurchaseConfirmation(input) {
  return input!==null&&typeof input==='object'&&!Array.isArray(input)&&
    Object.keys(input).length===2&&Object.hasOwn(input,'draft')&&Object.hasOwn(input,'confirm')&&
    typeof input.confirm==='string'&&/^[a-f0-9]{64}$/.test(input.confirm)&&
    input.draft!==null&&typeof input.draft==='object'&&!Array.isArray(input.draft)&&
    Object.keys(input.draft).length===2&&Array.isArray(input.draft.ingredients)&&
    input.draft.ingredients.length===0&&Array.isArray(input.draft.purchases)&&
    input.draft.purchases.length>0&&input.draft.purchases.length<=500;
}

// Installed before any command handlers. Existing authorization still runs on allowed reads.
// Unknown operations and newly added POST routes default to denied.
export function mountOwnerPreview(app, express, cash=false) {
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
      if(cash&&cashOperation(op))return next();
      if(['open','hold','checkout'].includes(op))
        return res.status(409).json({ok:false,code:'COMMERCIAL_HOLD'});
      // Direct invoice posting only: the existing cashier command rechecks live
      // OWNER/AAL2 and the inventory engine verifies scope, draft and signed preview.
      // No ingredient-master writes, PO workflow, physical count or billing unlock.
      if(op==='inventoryImport'&&isDirectPurchaseConfirmation(input))return next();
      if((op==='ownerReview'&&(input==null||input.section==='staff'&&Object.keys(input).length===1))||reads.has(op)||(op==='physicalStock'&&input==null)||
         (op==='inventoryImport'&&(input==null||Object.keys(input).length===1&&Object.hasOwn(input,'draft'))))
        return next();
      return deny(res);
    });
  });
}
