import {describe,it,expect,vi} from 'vitest';
import {getPosComposioConfig,posWhatsAppTransport,dispatchPosComposioReceipt} from '../services/posComposioWhatsApp';
import {POS_TAMIL_RECEIPT_TEMPLATE,POS_TAMIL_RECEIPT_TEMPLATE_ID,POS_TAMIL_RECEIPT_BODY,POS_TAMIL_RECEIPT_HEADER} from './posTamilReceiptTemplate';
import type {DurableWhatsAppOutboxRecord} from '../services/whatsappOutboxStore';
const env={POS_WHATSAPP_TRANSPORT:'COMPOSIO',POS_COMPOSIO_API_KEY:'synthetic',POS_COMPOSIO_CONNECTED_ACCOUNT_ID:'ca_fixture',POS_COMPOSIO_USER_ID:'fixture',WHATSAPP_PHONE_NUMBER_ID:'1538899789298059',WHATSAPP_WABA_ID:'1153607770460877'};
const record={id:'wa_fixture',category:'TRANSACTIONAL',format:'TEXT',within24hWindow:true,consentVerified:true,recipientPhone:'+919999999999',messageBody:'சோதனை'} as DurableWhatsAppOutboxRecord;
const response=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
const identity=()=>response({status:200,data:{data:[{id:env.WHATSAPP_PHONE_NUMBER_ID,display_phone_number:'+91 94887 13616',verified_name:'Paanagam'}]}});
describe('dedicated POS Composio transport',()=>{
 it('requires explicit account, user and exact sender, never a default or invalid selection',()=>{
  expect(posWhatsAppTransport({})).toBe('META_CLOUD_API');
  expect(posWhatsAppTransport({POS_WHATSAPP_TRANSPORT:'unknown'})).toBe('INVALID');
  expect(getPosComposioConfig(env)).not.toBeNull();
  for(const bad of [{POS_COMPOSIO_CONNECTED_ACCOUNT_ID:''},{POS_COMPOSIO_CONNECTED_ACCOUNT_ID:'whatsapp_alias'},{POS_COMPOSIO_USER_ID:''},{WHATSAPP_PHONE_NUMBER_ID:'999'},{WHATSAPP_WABA_ID:'999'},{POS_WHATSAPP_TRANSPORT:'META_CLOUD_API'}])expect(getPosComposioConfig({...env,...bad})).toBeNull();
 });
 it('verifies identity, sends Tamil once with durable callback and explicitly scoped account',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(identity()).mockResolvedValueOnce(response({status:200,data:{messages:[{id:'wamid.fixture'}]}}));
  expect(await dispatchPosComposioReceipt(record,getPosComposioConfig(env)!,fetcher)).toEqual({ok:true,statusCode:200,providerMessageId:'wamid.fixture'});
  expect(fetcher).toHaveBeenCalledTimes(2);
  const body=JSON.parse(String(fetcher.mock.calls[1][1]?.body));
  expect(body).toMatchObject({connected_account_id:'ca_fixture',user_id:'fixture',method:'POST',body:{biz_opaque_callback_data:'wa_fixture',text:{body:'சோதனை'}}});
 });
 it('blocks unapproved formats, consent and wrong identity without posting a message',async()=>{
  const fetcher=vi.fn<typeof fetch>();
  for(const bad of [{format:'PDF'},{category:'MARKETING'},{within24hWindow:false},{consentVerified:false}] as Partial<DurableWhatsAppOutboxRecord>[])expect((await dispatchPosComposioReceipt({...record,...bad},getPosComposioConfig(env)!,fetcher)).statusCode).toBe(422);
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(response({status:200,data:{data:[{id:'foreign'}]}}));
  expect((await dispatchPosComposioReceipt(record,getPosComposioConfig(env)!,fetcher)).ok).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('keeps uncertain acceptance ambiguous and distinguishes explicit upstream rejection',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(identity()).mockRejectedValueOnce(new Error('timeout'));
  expect(await dispatchPosComposioReceipt(record,getPosComposioConfig(env)!,fetcher)).toMatchObject({ok:false,ambiguous:true});
  fetcher.mockResolvedValueOnce(identity()).mockResolvedValueOnce(response({status:400,data:{error:{code:131047}}}));
  expect(await dispatchPosComposioReceipt(record,getPosComposioConfig(env)!,fetcher)).toMatchObject({ok:false,statusCode:400,ambiguous:false});
 });
});

describe('Tamil template dispatch',()=>{
 const receipt:DurableWhatsAppOutboxRecord={...record,purpose:'pos_receipt',format:'TEMPLATE',language:'ta',templateName:POS_TAMIL_RECEIPT_TEMPLATE,within24hWindow:false,tamilReceiptFields:['DEMO-001','14-12-2026','35.00','ரொக்கம்','செலுத்தப்பட்டது']};
 const tpl={id:POS_TAMIL_RECEIPT_TEMPLATE_ID,name:POS_TAMIL_RECEIPT_TEMPLATE,language:'ta',category:'UTILITY',components:[{type:'HEADER',format:'TEXT',text:POS_TAMIL_RECEIPT_HEADER},{type:'BODY',text:POS_TAMIL_RECEIPT_BODY}]};
 it('blocks pending approval and sends approved exact five parameters once',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(identity()).mockResolvedValueOnce(response({status:200,data:{data:[{...tpl,status:'PENDING'}]}}));
  expect((await dispatchPosComposioReceipt(receipt,getPosComposioConfig(env)!,fetcher)).statusCode).toBe(422);
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(identity()).mockResolvedValueOnce(response({status:200,data:{data:[{...tpl,status:'APPROVED'}]}})).mockResolvedValueOnce(response({status:200,data:{messages:[{id:'wamid.template'}]}}));
  expect((await dispatchPosComposioReceipt(receipt,getPosComposioConfig(env)!,fetcher)).ok).toBe(true);
  const body=JSON.parse(String(fetcher.mock.calls[4][1]?.body));
  expect(body.body.template).toEqual({name:POS_TAMIL_RECEIPT_TEMPLATE,language:{code:'ta'},components:[{type:'body',parameters:receipt.tamilReceiptFields!.map(text=>({type:'text',text}))}]});
 });
});
