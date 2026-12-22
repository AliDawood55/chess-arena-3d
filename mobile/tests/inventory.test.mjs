import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPayload} from '../scripts/inventory.mjs';

test('inventory rejects renamed WASM, archives, unexpected files and engine markers',()=>{
  for(const signature of ['0061736d01000000','504b0304','1f8b','7f454c46'])
    assert.throws(()=>verifyPayload('assets/a.js',Buffer.from(signature,'hex')));
  for(const text of ['AGFzbQEAAA','Stockfish 19 by ','Stockfish is free software'])
    assert.throws(()=>verifyPayload('assets/b.js',Buffer.from(text)));
  for(const name of ['stockfish.js','models/royal/new.glb','assets/bin.dat','assets/a.wasm.js'])
    assert.throws(()=>verifyPayload(name,Buffer.alloc(0)));
  verifyPayload('assets/board.js',Buffer.from('const value=1'));
});
