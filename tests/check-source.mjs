import {readdirSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import assert from 'node:assert/strict';

for(const dir of ['apps/web/src','apps/web/scripts','apps/api/scripts','packages/chess-core','tests']){
  for(const file of readdirSync(dir,{recursive:true})){
    if(!/\.m?js$/.test(file))continue;
    const path=join(dir,file);
    const check=spawnSync(process.execPath,['--check',path],{encoding:'utf8'});
    assert.equal(check.status,0,check.stderr);
  }
}
const html=readFileSync('apps/web/index.html','utf8');
const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(ids.length,new Set(ids).size,'Duplicate control ID');
for(const [,target] of html.matchAll(/\s(?:for|aria-labelledby|aria-controls)="([^"]+)"/g)){
  for(const id of target.split(' '))assert.ok(ids.includes(id),'Missing target '+id);
}
console.log('Syntax and interface references verified');
