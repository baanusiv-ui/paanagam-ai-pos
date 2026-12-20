import assets from './catalogue-assets.json' with {type:'json'};
import {build} from 'esbuild';
import {copyFileSync,mkdirSync} from 'node:fs';
const endpoint=process.env.DESKTOP_ACCEPTANCE_ORIGIN||'';
if(endpoint&&(!/^https:\/\/[a-z0-9.-]+$/.test(endpoint)||!endpoint.includes('acceptance')))throw Error('Isolated HTTPS acceptance host required');
mkdirSync('desktop/dist',{recursive:true});
for(const file of ['preload.cjs','index.html'])copyFileSync('desktop/'+file,'desktop/dist/'+file);
mkdirSync('desktop/dist/icons',{recursive:true});
for(const row of assets)if(row.icon)copyFileSync('desktop/icons/'+row.icon,'desktop/dist/icons/'+row.icon);
copyFileSync('desktop/IMAGE-CREDITS.txt','desktop/dist/IMAGE-CREDITS.txt');
for(const renderer of [false,true]){
 const output=await build({entryPoints:['desktop/'+(renderer?'renderer.jsx':'main.mjs')],outfile:'desktop/dist/'+(renderer?'renderer.js':'main.cjs'),
 platform:renderer?'browser':'node',format:renderer?'iife':'cjs',bundle:true,metafile:true,external:['electron'],loader:{'.jpg':'dataurl'},
 define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}',DESKTOP_ACCEPTANCE_ORIGIN:JSON.stringify(endpoint)}});
 if(Object.keys(output.metafile.inputs).some(n=>/node_modules\/(?:@firebase|firebase)/.test(n)))throw Error('Forbidden desktop dependency');
}
