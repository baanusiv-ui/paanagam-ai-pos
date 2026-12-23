import {googleSession} from '../../supabase-runtime/google-owner-authorization.mjs';
import {adminMirror,isAdminGrant} from '../../supabase-runtime/admin-grant.mjs';
import {allowsRegisterSession} from './posSqlCheckoutStore';
import {createHmac,randomUUID} from 'node:crypto';
import {createPurchaseDraft,transitionPurchase,validateSupplier} from '../engines/procurementEngine';
import type {PurchaseOrder,Supplier,UserRole} from '../types/domain';

const branchId='branch_valayapatty';
type Access={ok:boolean;role:UserRole;userId:string;aal:string;organizationId:string;outletId:string};
type Query=(sql:string,args:string[])=>Promise<{rows:{collection_path:string;document_id:string;body:any}[]}>;
export function canPurchase(a:Access,op:string){
 return a.ok===true&&(allowsRegisterSession(a.role,a.aal)||(op==='supplier'&&!!googleSession(a)))&&a.organizationId==='paanagam'&&a.outletId===branchId&&
  (['OWNER','BRANCH_MANAGER'].includes(a.role)||a.role==='INVENTORY_MANAGER'&&op==='submit')&&
  ['supplier','submit','approve','order','cancel'].includes(op);
}
export async function purchase(query:Query,a:Access,input:any){
 if((isAdminGrant(a)&&input?.op!=='supplier')||!canPurchase(a,input?.op)||!Number.isSafeInteger(input.revision))throw Error('Purchase access denied');
 const {rows}=await query(`select collection_path,document_id,body from pos.checkout_candidate_documents
  where organization_id=$1 and outlet_id=$2 and (collection_path='ingredients'
  or (collection_path in ('posProcurement','branches','posInventory') and document_id=$2)
  or (collection_path='users' and document_id=$3))`,[a.organizationId,branchId,a.userId]);
 const doc=(p:string)=>rows.find(r=>r.collection_path===p)?.body;
 const user=doc('users');
 const retired=googleSession(a)&&(user===undefined||user?.active===false&&user.role==='CASHIER'&&user.uid===a.userId&&user.branchId===branchId);
 if((!retired&&!adminMirror(a,user)&&(user?.active!==true||user.uid!==a.userId||user.role!==a.role||user.branchId!==branchId))||
  doc('branches')?.active!==true||doc('posInventory')?.state!=='RECONCILED_READ_ONLY')throw Error('Inactive');
 const source=doc('posProcurement');
 const orders:PurchaseOrder[]=source?.purchaseOrders??[],suppliers:Supplier[]=source?.suppliers??[];
 const {revision,op}=input;
 if((source?.revision??0)!==revision)throw Error('Refresh stock');
 const actor={uid:a.userId,branchId,role:a.role},now=new Date().toISOString();
 let item;
 if(op==='supplier'){
  const details=validateSupplier({name:input.name,gstin:input.gstin,phone:input.phone,creditDays:input.creditDays},suppliers);
  item={...details,id:randomUUID(),active:true};
 }else if(op==='submit'){
  const poNumber=input.poNumber.trim().toUpperCase();
  if(!/^[A-Z0-9][A-Z0-9./_-]{0,63}$/.test(poNumber)||orders.some(o=>o.poNumber.toUpperCase()===poNumber))throw Error('Check order number');
  const ingredients=rows.filter(r=>r.collection_path==='ingredients').map(r=>({...r.body,id:r.document_id}));
  const draft=createPurchaseDraft({id:randomUUID(),poNumber,branchId,actorUid:actor.uid,supplierId:input.supplierId,
   items:input.items,suppliers,ingredients,now});
  item=transitionPurchase(draft,'SUBMITTED',actor,now);
 }else{
  const order=orders.find(o=>o.id===input.id);
  if(!order||!['SUBMITTED','APPROVED'].includes(order.status))throw Error('Order unavailable');
  item=transitionPurchase(order,op==='approve'?'APPROVED':op==='order'?'ORDERED':'CANCELLED',actor,now,input.reason);
 }
 const body=JSON.stringify({op,revision,item}),deadline=Math.floor(Date.now()/1000)+20;
 const key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!key||!/^[a-f0-9]{64}$/.test(key))throw Error('Broker unavailable');
 const proof=createHmac('sha256',Buffer.from(key,'hex')).update(['purchase-v1','pos','paanagam',branchId,actor.uid,deadline,body].join(':')).digest('hex');
 await query("select pos.append_purchase_v1($1,$2,$3,decode($4,'hex'))",[actor.uid,String(deadline),body,proof]);
 return {ok:true};
}
