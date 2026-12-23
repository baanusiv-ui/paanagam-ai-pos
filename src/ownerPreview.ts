export function showOwnerPreview(purchases=false){
  document.title='Owner preview · '+document.title;
  const notice=document.createElement('aside');
  notice.textContent=purchases?'Owner preview · Direct purchases enabled · Billing disabled':'Owner preview · Read only · No billing or posting';
  notice.setAttribute('role','status');
  notice.style.cssText='position:fixed;bottom:0;right:0;pointer-events:none;z-index:99999;background:#653700;color:white;font:12px system-ui;padding:2px 6px';
  document.body.append(notice);
}
