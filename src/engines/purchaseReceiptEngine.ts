import { Ingredient, PurchaseOrder, Supplier, PurchaseBatch, StockMovement, JournalEntry, UserRole, IngredientCostSnapshot } from '../types/domain';
import { normalizeUnit } from './unitConversionEngine';
import { createBalancedJournalEntry } from './accountingEngine';
import { canManageWastageAndStock } from '../utils/rbac';

export interface ReceiptLineInput {
  ingredientId:string; qty:number; netPaise:number; cgstPaise:number; sgstPaise:number; igstPaise:number; expiryDate?:string; batchCode:string;
}
export interface ReceiptInput {
  invoiceNumber:string; invoiceDate:string; invoiceTotalPaise:number; taxTreatment:'NON_RECOVERABLE'|'RECOVERABLE'; lines:ReceiptLineInput[];
}
export interface PurchaseReceiptPlan {
  id:string; invoiceKey:string; invoiceNumber:string; invoiceDate:string; poId:string; branchId:string; supplierId:string; receivedBy:string; receivedAt:string;
  netPaise:number; taxPaise:number; totalPaise:number; lines:ReceiptLineInput[]; updatedOrder:PurchaseOrder; batches:PurchaseBatch[]; movements:StockMovement[]; journal:JournalEntry; costSnapshots:IngredientCostSnapshot[];
}
const roundQty=(n:number)=>Number(n.toFixed(6));
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const validDay=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export function planPurchaseReceipt(p:{id:string;po:PurchaseOrder;input:ReceiptInput;suppliers:Supplier[];ingredients:Ingredient[];prior:PurchaseReceiptPlan[];actor:{uid:string;role:UserRole;branchId:string};day:string;now:string}):PurchaseReceiptPlan {
  const {id,po,input,suppliers,ingredients,prior,actor,day,now}=p;
  if (!id||!actor.uid||!canManageWastageAndStock(actor.role)||actor.branchId!==po.branchId||po.branchId==='ALL') throw Error('Authorized receiving role and matching branch required.');
  if (!['ORDERED','PARTIALLY_RECEIVED'].includes(po.status)||!po.approvedByUid) throw Error('An independently approved and ordered PO is required.');
  if (suppliers.filter(s=>s.id===po.supplierId).length!==1||!suppliers.some(s=>s.id===po.supplierId&&s.active!==false)) throw Error('Supplier is not active.');
  const invoiceNumber=input.invoiceNumber.trim().toUpperCase();
  if (!invoiceNumber||invoiceNumber.length>100||!validDay(input.invoiceDate)||!validDay(day)||input.invoiceDate>day) throw Error('Valid invoice number and non-future invoice date required.');
  const year=Number(input.invoiceDate.slice(0,4))-(Number(input.invoiceDate.slice(5,7))<4?1:0);
  const invoiceKey=JSON.stringify([po.supplierId,year,invoiceNumber]);
  if (prior.some(r=>r.id===id||r.invoiceKey===invoiceKey)) throw Error('Duplicate receipt or supplier invoice.');
  if (!input.lines.length||new Set(input.lines.map(l=>l.ingredientId)).size!==input.lines.length) throw Error('Add unique received lines.');
  if (input.taxTreatment!=='NON_RECOVERABLE'&&input.taxTreatment!=='RECOVERABLE') throw Error('Select tax treatment.');
  // Reject stale PO versions, including rapid double-clicks in the demo coordinator.
  for(const line of po.items){
    const previous=roundQty(prior.filter(r=>r.poId===po.id).flatMap(r=>r.lines).filter(l=>l.ingredientId===line.ingredientId).reduce((s,l)=>s+l.qty,0));
    if(previous!==roundQty(line.receivedQty??0)) throw Error('PO receipt history changed or is unavailable. Reload/reconcile.');
  }
  let netPaise=0,taxPaise=0;const batches:PurchaseBatch[]=[],movements:StockMovement[]=[],costSnapshots:IngredientCostSnapshot[]=[];
  for(const line of input.lines){
    const ordered=po.items.find(l=>l.ingredientId===line.ingredientId);
    const ing=ingredients.find(i=>i.id===line.ingredientId&&i.active!==false);
    if(!ordered||!ing) throw Error('Receipt line is not an active PO ingredient.');
    const unit=normalizeUnit(ing.storageUnit||ing.unit);
    if(unit==='nos'&&!Number.isSafeInteger(line.qty))throw Error('Whole pieces required.');
    if(!ordered.unit||ordered.unit!==unit) throw Error('Storage unit changed or legacy order lacks unit. Reconcile first.');
    const remaining=roundQty(ordered.qty-(ordered.receivedQty??0));
    if(!Number.isFinite(line.qty)||line.qty<=0||line.qty!==roundQty(line.qty)||line.qty>remaining) throw Error('Received quantity must be positive and within the outstanding quantity.');
    if(![line.netPaise,line.cgstPaise,line.sgstPaise,line.igstPaise].every(money)||line.netPaise<=0) throw Error('Invoice amounts must be nonnegative integer paise.');
    if(line.netPaise!==Math.round(line.qty*ordered.unitCostPaise)) throw Error('Invoice price differs from approved PO. Resolve price variance before receipt.');
    if((line.igstPaise>0&&(line.cgstPaise>0||line.sgstPaise>0))||line.cgstPaise!==line.sgstPaise) throw Error('Invalid GST split: use equal CGST/SGST or IGST only.');
    const tax=line.cgstPaise+line.sgstPaise+line.igstPaise;
    if(tax>0&&input.taxTreatment==='RECOVERABLE') throw Error('Recoverable GST ledger mapping is not verified. Receipt posting blocked.');
    if(tax>0&&!suppliers.find(s=>s.id===po.supplierId)?.gstin) throw Error('GST invoice requires supplier GSTIN.');
    if((ing.perishable&&!line.expiryDate)||(line.expiryDate&&(!validDay(line.expiryDate)||line.expiryDate<day))) throw Error('Valid non-expired lot expiry required.');
    const batchCode=line.batchCode.trim();
    if(!batchCode||batchCode.length>100) throw Error('Supplier lot/batch code required.');
    if(!money(line.netPaise+tax)) throw Error('Invalid capitalized inventory amount.');
    const value=line.netPaise+tax,unitCostPaise=value/line.qty;
    if(!Number.isFinite(unitCostPaise)||!Number.isSafeInteger(Math.round(unitCostPaise*10000))) throw Error('Invalid unit valuation.');
    const batchId=id+':'+line.ingredientId;
    batches.push({id:batchId,branchId:po.branchId,ingredientId:line.ingredientId,supplierId:po.supplierId,batchCode,initialQty:line.qty,remainingQty:line.qty,unitCostPaise,unitCostMicroPaise:Math.round(unitCostPaise*10000),originalInvoiceTotalPaise:value,remainingInvoiceValuePaise:value,receivedAt:now,...(line.expiryDate?{expiryDate:line.expiryDate}:{}),sourceType:'PURCHASE',status:'ACTIVE',idempotencyKey:'PO_GRN:'+batchId});
    movements.push({id:'mv:'+batchId,idempotencyKey:'PO_GRN:'+batchId,branchId:po.branchId,ingredientId:line.ingredientId,batchId,movementType:'GRN_IN',qtyDeltaBase:line.qty,unitCostPaise,totalCostPaise:value,referenceId:id,notes:'PO '+po.poNumber+' invoice '+invoiceNumber,actorUid:actor.uid,createdAt:now});
    costSnapshots.push({id:'cost:'+batchId,ingredientId:line.ingredientId,pricePerStorageUnitPaise:unitCostPaise,purchasePricePaise:unitCostPaise,purchaseUnit:unit,storageUnit:unit,recordedAt:now,source:'PO GRN '+id});
    netPaise+=line.netPaise;taxPaise+=tax;
  }
  const totalPaise=netPaise+taxPaise;
  if(!money(totalPaise)||totalPaise<=0||!money(input.invoiceTotalPaise)||totalPaise!==input.invoiceTotalPaise) throw Error('Invoice total does not reconcile to received lines and tax.');
  const items=po.items.map(l=>({...l,receivedQty:roundQty((l.receivedQty??0)+(input.lines.find(r=>r.ingredientId===l.ingredientId)?.qty??0))}));
  const updatedOrder:PurchaseOrder={...po,items,status:items.every(l=>l.receivedQty===roundQty(l.qty))?'RECEIVED':'PARTIALLY_RECEIVED',updatedAt:now};
  const journal=createBalancedJournalEntry({id:'je:'+id,branchId:po.branchId,referenceId:id,narration:'PO receipt '+po.poNumber+' / '+invoiceNumber,postedBy:actor.uid,lines:[{accountCode:'1200',accountName:'Inventory (FIFO Stock)',debitPaise:totalPaise,creditPaise:0},{accountCode:'2200',accountName:'Accounts Payable (Suppliers)',debitPaise:0,creditPaise:totalPaise}]});
  return {id,invoiceKey,invoiceNumber,invoiceDate:input.invoiceDate,poId:po.id,branchId:po.branchId,supplierId:po.supplierId,receivedBy:actor.uid,receivedAt:now,netPaise,taxPaise,totalPaise,lines:input.lines.map(l=>({...l})),updatedOrder,batches,movements,journal:{...journal,date:now,createdAt:now},costSnapshots};
}
