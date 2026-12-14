const HOST = 'pos.96degree.co.in';
const ORIGIN = 'https://paanagampos-1000670241728.asia-southeast1.run.app';
const HOP = ['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade'];
function strip(h) {
 const nominated=(h.get('connection')||'').split(',').map(v=>v.trim()).filter(Boolean);
 for (const k of [...HOP,...nominated]) h.delete(k);
}
function error(status, message) {
 return new Response(message,{status,headers:{'Cache-Control':'private, no-store','Content-Type':'text/plain; charset=utf-8'}});
}
export default {async fetch(request) {
 const incoming=new URL(request.url);
 if (incoming.hostname!==HOST) return error(404,'Not found');
 if (incoming.protocol!=='https:') {
  incoming.protocol='https:';
  return new Response(null,{status:308,headers:{Location:incoming.href,'Cache-Control':'no-store'}});
 }
 const upstream=new URL(ORIGIN);
 upstream.pathname=incoming.pathname;
 upstream.search=incoming.search;
 const headers=new Headers(request.headers);
 strip(headers);
 for (const k of [...headers.keys()]) if(k==='host'||k==='forwarded'||k.startsWith('x-forwarded-')) headers.delete(k);
 headers.set('X-Forwarded-Host',HOST);
 headers.set('X-Forwarded-Proto','https');
 try {
  const res=await fetch(upstream,{method:request.method,headers,body:request.body,redirect:'manual',cache:'no-store'});
  const out=new Response(res.body,res);
  strip(out.headers);
  const location=out.headers.get('Location');
  if(location) {
   try { const dest=new URL(location); if(dest.origin===ORIGIN) {dest.protocol='https:';dest.host=HOST;out.headers.set('Location',dest.href);} } catch {}
  }
  out.headers.set('Cache-Control','private, no-store, max-age=0');
  out.headers.set('CDN-Cache-Control','no-store');
  out.headers.set('Cloudflare-CDN-Cache-Control','no-store');
  return out;
 } catch { return error(502,'POS upstream unavailable'); }
}};
