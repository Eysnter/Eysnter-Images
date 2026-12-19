import {build} from 'esbuild';
import {readdirSync, unlinkSync, cpSync, readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';

const source = 'frontend-dist';
const out = 'public';
const shell = readFileSync(join(source,'index.html'),'utf8')
  .replace('<head>', '<head><meta name="edgeone-pages" content="1">');
if (!shell.includes('edgeone-pages') || !shell.includes('id="app"')) throw Error('Invalid gallery shell');

// The duck SVG depends on its container for sizing. Keep the entire loader
// in the document so it works even before any static assets arrive.
const loader = path => readFileSync(join(source,path),'utf8');
const html = shell
  .replace(/<link rel="preload" href="\/entry\/[^"]+\.js" as="script">/, '')
  .replace(/<link rel="stylesheet" href="(\/entry\/[^"]+\.css)">/,
    (_, path) => '<style>' + loader(path) + '</style>')
  .replace(/<script[^>]* src="(\/entry\/[^"]+\.js)"><\/script>/,
    (_, path) => '<script>' + loader(path) + '</script>')
  .replace('</script>', () => '</script>' + readFileSync(new URL('./startup.html',import.meta.url),'utf8'));
if (html.includes('"/entry/') || !html.includes('.entry-loader-duck{') || !html.includes('__siteEntry=')) {
  throw Error('Could not embed the gallery loader');
}

mkdirSync(out,{recursive:true});
for (const entry of ['css','fonts','img','js','static','gallery.svg']) {
  cpSync(join(source,entry),join(out,entry),{recursive:true,filter:path => !/\.(gz|map)$/.test(path)});
}
for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
  if (!existsSync(join(source,path)) || !existsSync(join(out,path))) throw Error('Missing asset ' + path);
}
writeFileSync(join(out,'index.html'),html);

const mode = process.env.DB_TYPE || 'kv';
if (!['kv','mysql'].includes(mode)) throw Error('EdgeOne DB_TYPE must be kv or mysql');
const mysql = mode === 'mysql';
const active = mysql ? 'cloud-functions' : 'edge-functions';
const inactive = mysql ? 'edge-functions' : 'cloud-functions';
const routes = 'deploy/edgeone/routes';

const result = await build({
  entryPoints:[mysql ? 'deploy/mysql/cloud.js' : 'deploy/edgeone/handler.js'],
  external:mysql ? ['mysql2/promise','node:buffer'] : [],
  bundle:true, platform:'browser', format:'esm', target:'es2022', minify:true,
  outfile:'deploy/edgeone/generated.js', write:false
});
const bundle = result.outputFiles[0];
if (bundle.contents.length > 5_000_000) throw Error('Edge function exceeds 5 MB');
writeFileSync(bundle.path,bundle.contents);
// Remove only unchanged generated wrappers when switching runtime.
for (const entry of readdirSync(routes,{recursive:true,withFileTypes:true})) {
  if (!entry.isFile()) continue;
  const template = join(entry.parentPath,entry.name);
  const stale = join(inactive,template.slice(routes.length+1));
  if (existsSync(stale)) {
    if (!readFileSync(stale).equals(readFileSync(template))) throw Error('Conflicting route: ' + stale);
    unlinkSync(stale);
  }
}
cpSync(routes,active,{recursive:true});
console.log('EdgeOne Pages ready: public/ and ' + active + '/ (' + bundle.contents.length + ' bytes)');
