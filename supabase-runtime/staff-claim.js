// One-time invitation is the credential. Never accept an email, role or outlet from the caller.
Deno.serve(async request=>{
 const origin='https://paanagam-pos-supabase-candidate.onrender.com';
 const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'};
 const reply=(body,status=200)=>Response.json(body,{headers,status});
 if(request.method==='OPTIONS')return new Response(null,{headers});
 if(request.method!=='POST'||request.headers.get('origin')!==origin)return reply({},403);
 try{
  const {code}=await request.json();
  if(typeof code!=='string'||!/^[a-f0-9]{64}$/.test(code))throw Error();
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const post=async(path,body)=>{
   const r=await fetch('https://dmazzhiyljwxwthkzsuv.supabase.co'+path,{method:'POST',
    headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
   if(!r.ok)throw Error();
   return r.json();
  };
  const claim=await post('/rest/v1/rpc/pos_claim_staff_invite_v1',{secret:code});
  if(claim.existing===true)return reply({existing:true});
  if(!claim.email||claim.existing!==false)throw Error();
  const invite=await post('/auth/v1/admin/generate_link',{type:'invite',email:claim.email});
  if(!invite.hashed_token||invite.verification_type!=='invite')throw Error();
  return reply({hash:invite.hashed_token});
 }catch{return reply({error:'Invitation unavailable'},403);}
});
