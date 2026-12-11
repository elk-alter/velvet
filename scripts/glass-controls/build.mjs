import {readFileSync,writeFileSync} from 'node:fs';
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
const require=createRequire(import.meta.url);
const cssCli=resolve(dirname(require.resolve('@tailwindcss/cli/package.json')),'dist/index.mjs');
execFileSync(process.execPath,[cssCli,'-i','controls.css','-o','../../web/glass-controls.css','--minify'],{stdio:'inherit'});
await build({entryPoints:['controls.jsx'],outfile:'../../web/glass-controls.js',bundle:true,format:'esm',target:'es2020',jsx:'automatic',minify:true,legalComments:'eof',define:{'process.env.NODE_ENV':'"production"'}});

const notices=[['Liquid Glass','components/liquid-glass/LICENSE'],...['react','react-dom','scheduler','@ui-sdk/core','@ui-sdk/react','tailwindcss'].map(name=>[name,'node_modules/'+name+'/LICENSE'])];
writeFileSync('../../web/glass-controls.LICENSE.txt',notices.map(([name,file])=>name+'\n'+readFileSync(file,'utf8').trim()).join('\n\n')+'\n');
