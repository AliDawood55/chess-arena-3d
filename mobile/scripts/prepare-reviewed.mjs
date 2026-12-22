import {execFileSync} from 'node:child_process';
import {cpSync,existsSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';

if(resolve('.')!==resolve(import.meta.dirname,'..')||!process.argv[2])throw Error('Run from mobile with path to the Royal models directory');
const base='2bdc7c86eae7545e02aac5e44ec1ce67ca0f4e32';
const [renderer,web,backend]=["475d84e2361cb66ed808c4b29b8d16c7bd0202f1","cc1a79b0a7898373cad371d5585fc3b908c0aae4","94d3c5f6f3188081cf0069f853e710c968f1ea84"];
const dest=resolve('.tools/integrated'),royal=resolve(process.argv[2]);
if(!existsSync(join(royal,'manifest.json')))throw Error('Missing Royal manifest');
if(existsSync(dest))throw Error('Existing checkout preserved. Reuse with build-reviewed or prepare a fresh directory separately.');
mkdirSync('.tools',{recursive:true});
const git=(...args)=>execFileSync('git',args,{stdio:'inherit'});
for(const rev of [base,renderer,web,backend])git('cat-file','-e',rev+'^{commit}');
git('worktree','add','--detach',dest,web);
for(const rev of [renderer,backend]){
 const patch=execFileSync('git',['-C',dest,'diff','--binary',base,rev],{maxBuffer:64*1024*1024});
 execFileSync('git',['-C',dest,'apply','--index','-'],{input:patch});
}
const tree=execFileSync('git',['-C',dest,'write-tree'],{encoding:'utf8'}).trim();
if(tree!=='b7d054fccc458333c5f7258b5004d91d7ad1cad4')throw Error('Unexpected tree');
cpSync(royal,join(dest,'apps/web/public/models/royal'),{recursive:true,errorOnExist:true,force:false});
console.log('Prepared reviewed tree',tree);
