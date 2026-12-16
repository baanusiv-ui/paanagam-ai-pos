import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';
export default defineConfig({plugins:[react(),{
 name:'reject-firebase-runtime',
 moduleParsed({id}){
  if(/\/node_modules\/(?:@firebase|firebase|firebase-admin)\//.test(id.replaceAll('\\','/')))this.error('Firebase in candidate browser graph');
 }
}],publicDir:false,build:{outDir:'dist-supabase-candidate',emptyOutDir:true,sourcemap:false,rollupOptions:{input:{candidate:resolve(process.cwd(),'supabase-candidate.html'),expenses:resolve(process.cwd(),'expenses.html')}}}});
