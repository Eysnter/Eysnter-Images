import {build} from 'esbuild';
import {cpSync, readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';

const source = 'frontend-dist';
const out = 'public';
const html = readFileSync(join(source,'index.html'),'utf8')
  .replace('<head>', '<head><meta name="edgeone-pages" content="1">');
if (!html.includes('edgeone-pages') || !html.includes('id="app"')) throw Error('Invalid gallery shell');
for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
  if (!existsSync(join(source,path))) throw Error('Missing asset ' + path);
}

mkdirSync(out,{recursive:true});
for (const entry of ['css','entry','fonts','img','js','static','gallery.svg']) {
  cpSync(join(source,entry),join(out,entry),{recursive:true,filter:path => !/\.(gz|map)$/.test(path)});
}
writeFileSync(join(out,'index.html'),html);

// Prebundle for the edge runtime: no node:sqlite, HTTP server or filesystem.
const result = await build({
  stdin:{contents:`import {createHandler} from './deploy/edgeone/handler.js';
    export const handler = createHandler(${JSON.stringify(html)});`, resolveDir:process.cwd()},
  bundle:true, platform:'browser', format:'esm', target:'es2022', minify:true,
  outfile:'deploy/edgeone/generated.js', write:false
});
const bundle = result.outputFiles[0];
if (bundle.contents.length > 5_000_000) throw Error('Edge function exceeds 5 MB');
writeFileSync(bundle.path,bundle.contents);
console.log('EdgeOne Pages ready: public/ and edge-functions/ (' + bundle.contents.length + ' bytes)');
