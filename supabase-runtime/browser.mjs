// Official SDK; browser-side publishable key only. Candidate tab storage isolates sessions.
import {createClient} from '@supabase/supabase-js';
export const SUPABASE_URL='https://dmazzhiyljwxwthkzsuv.supabase.co';
export function createCandidateBrowserClient(publishableKey,storage,googleOnly=false){
 if(typeof publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey))throw Error('Expected Supabase publishable key');
 return createClient(SUPABASE_URL,publishableKey,{auth:{flowType:'pkce',storage,storageKey:googleOnly?'paanagam-pos-google-owner-v1':'paanagam-pos-candidate-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
}
