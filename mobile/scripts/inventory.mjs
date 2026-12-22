import {readdirSync,lstatSync,readFileSync} from 'node:fs';
import {join} from 'node:path';

// Reject unexpected files and executable signatures even with renamed extensions.
// This is a packaging tripwire. Provenance still requires a separate release review.
export function verifyPayload(name,bytes) {
  if (/stockfish|\.wasm|\.nnue|(^|\/)engine(\/|$)/i.test(name) ||
      !/^(?:index\.html|native-shell\.js|native-profile\.json|cordova(?:_plugins)?\.js|court\.webp|icons\/(?:apple-touch-icon|icon-192|icon-512|maskable-512)\.png|assets\/[\w.-]+\.(?:css|js)|models\/royal\/(?:manifest\.json|(?:board|hall|[wb][qkrnbp])\.glb))$/.test(name))
    throw Error('Unexpected web payload');
  if (bytes.includes(Buffer.from('0061736d01000000','hex')) || bytes.includes('AGFzbQEAAA') ||
      /^(?:1f8b|504b0304|7f454c46|feedfacf|cffaedfe)/.test(bytes.subarray(0,4).toString('hex')) ||
      (name.endsWith('.js') && /(?:\bStockfish is free software|\bStockfish (?:\d+|dev) by |EvalFileDefaultName)/i.test(bytes.toString())))
    throw Error('Possible engine or packed payload');
}

export function verifyInventory(root) {
  for(const name of readdirSync(root,{recursive:true})){
    const path=join(root,name);
    const stat=lstatSync(path);
    if(stat.isDirectory())continue;
    if(!stat.isFile()||stat.size>32*1024*1024)throw Error('Unsafe asset');
    verifyPayload(name.replaceAll('\\','/'),readFileSync(path));
  }
}
