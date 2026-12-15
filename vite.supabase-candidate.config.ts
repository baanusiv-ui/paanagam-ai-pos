import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';
export default defineConfig({plugins:[react()],publicDir:false,build:{outDir:'dist-supabase-candidate',emptyOutDir:true,sourcemap:false,rollupOptions:{input:resolve(process.cwd(),'supabase-candidate.html')}}});
