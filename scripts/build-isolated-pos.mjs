import {build} from 'esbuild';
import {isBuiltin} from 'node:module';
import {readFile} from 'node:fs/promises';
const read = async name => JSON.parse(await readFile('supabase-runtime/'+name,'utf8'));
const {dependencies} = await read('package.json');
const lock = await read('package-lock.json');
for (const path of Object.keys(lock.packages)) {
  if (/node_modules\/(?:@firebase\/|firebase(?:-admin)?$)/.test(path)) throw Error('Firebase in isolated runtime');
}
const result = await build({
  entryPoints:['supabase-runtime/launch.mjs'], outfile:'supabase-runtime/dist/launch.mjs',
  platform:'node', format:'esm', bundle:true, packages:'external', metafile:true
});
for (const output of Object.values(result.metafile.outputs)) {
  for (const {path} of output.imports) {
    if (!isBuiltin(path) && !Object.hasOwn(dependencies,path)) throw Error('Undeclared isolated dependency '+path);
  }
}
