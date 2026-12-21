const target='https://96degree.co.in/api/webhooks/pos-menu';

export async function notifyWebsiteMenuUpdated(env=process.env,send=fetch){
 const token=env.POS_MENU_SYNC_TOKEN;
 if(typeof token!=='string'||token.length<32)return 'not_configured';
 try{
  const response=await send(target,{
   method:'POST',redirect:'error',cache:'no-store',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
   body:JSON.stringify({event:'menu.updated',outletId:'valayapatty-namakkal'}),
   signal:AbortSignal.timeout(12000)
  });
  if(!response.ok)return 'unavailable';
  const body=await response.json();
  // An empty feed or an old acknowledgement cannot certify the opening menu.
  return body?.ok===true&&Number.isSafeInteger(body.itemCount)&&body.itemCount>0?'refreshed':'unavailable';
 }catch{return 'unavailable';}
}
