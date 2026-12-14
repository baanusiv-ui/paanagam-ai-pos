// Optional consent for this purchase only; no marketing subscription or customer profile creation.
export type CheckoutReceiptContact={phone:string;consent:true};
export function validateCheckoutReceiptContact(value:unknown):CheckoutReceiptContact|undefined{
 if(value===undefined)return undefined;
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid receipt contact.');
 const input=value as Record<string,unknown>;
 if(Object.keys(input).length!==2||input.consent!==true||typeof input.phone!=='string'||!/^\+91[6-9]\d{9}$/.test(input.phone))throw Error('Valid +91 mobile and explicit receipt consent required.');
 return {phone:input.phone,consent:true};
}
