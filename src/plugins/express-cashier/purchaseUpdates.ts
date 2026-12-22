const eventName='pos-purchase-posted';

// This is only an invalidation signal. Never send financial data across tabs.
export function announcePurchase(op:string,result:{posted?:string;id?:string;deduplicated?:boolean}|null){
  if(!(op==='inventoryImport'&&result?.posted)&&!(op==='receive'&&result?.id&&!result.deduplicated))return;
  window.dispatchEvent(new Event(eventName));
  try{
    const channel=new BroadcastChannel(eventName);
    channel.postMessage(eventName);
    channel.close();
  }catch{/* Terminals without BroadcastChannel use the authenticated check below. */}
}

export function watchPurchases(invalidate:()=>void,check:()=>Promise<void>){
  let channel:BroadcastChannel|undefined;
  let checking=false;
  const poll=async()=>{
    if(document.hidden||checking)return;
    checking=true;
    try{await check();}finally{checking=false;}
  };
  const visible=()=>{if(!document.hidden)invalidate();};
  window.addEventListener(eventName,invalidate);
  window.addEventListener('online',invalidate);
  document.addEventListener('visibilitychange',visible);
  try{
    channel=new BroadcastChannel(eventName);
    channel.onmessage=invalidate;
  }catch{/* Optional on embedded terminals. */}
  const timer=window.setInterval(poll,15000);
  return ()=>{
    window.clearInterval(timer);
    channel?.close();
    window.removeEventListener(eventName,invalidate);
    window.removeEventListener('online',invalidate);
    document.removeEventListener('visibilitychange',visible);
  };
}
