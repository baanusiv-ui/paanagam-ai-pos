// POS-only PKCE transition. Existing server authorization remains unchanged.
// Never accept an arbitrary redirect target or an OAuth token from the URL.
export function googleRedirect(origin){
 const url=new URL(origin);
 if(url.origin!==origin||!['https:','http:'].includes(url.protocol)||
    (url.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(url.hostname)))throw Error('Invalid POS origin');
 return url.origin+'/supabase-candidate.html';
}
export async function beginGoogleSignIn(client,origin){
 const r=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:googleRedirect(origin),queryParams:{prompt:'select_account'}}});
 if(r.error)throw Error('Google sign-in unavailable');
}
export async function completeGoogleCallback(client,location,history,cleanQuery,enabled){
 const params=new URLSearchParams(location.search);
 const codes=params.getAll('code');
 const failed=params.has('error')||params.has('error_code')||params.has('error_description');
 if(location.search||location.hash)history.replaceState({},'',location.pathname+cleanQuery);
 if(failed||codes.length>1)throw Error('Google sign-in failed');
 if(codes.length===0)return;
 if(!enabled||!codes[0]||codes[0].length>2048)throw Error('Google sign-in unavailable');
 const result=await client.auth.exchangeCodeForSession(codes[0]);
 if(result.error||!result.data?.session)throw Error('Google sign-in failed');
}
