import test from 'node:test';
import assert from 'node:assert/strict';
import { networkLedger, summarize, coldOnlyDownloads, visitReport } from './metrics.mjs';

// Synthetic event sequences only. No browser, server, credentials or filesystem required.
const origin = 'http://127.0.0.1:59123';
const marks = {home:20, play:100, boardFrame:125, select:500, selectedFrame:518,
  back:900, reopenedFrame:932, end:1250};

function fixture() {
  const ledger = networkLedger(origin);
  let id = 0;
  function send(path, ms, {status=200, bytes=100, cache=false, state='finished', method='GET'} = {}) {
    const requestId = String(++id);
    ledger.start({requestId, request:{url:origin+path, method}, timestamp:(1000+ms)/1000});
    if (cache) ledger.cached({requestId});
    if (status !== null) ledger.response({requestId,response:{status}});
    if (state !== 'pending') ledger.finish({requestId,encodedDataLength:bytes},state === 'failed');
  }
  const rows = () => ledger.snapshot(1);
  const report = () => visitReport(rows(),marks,'2d','2d',0,250);
  return {send,rows,report};
}

test('navigation, board and selection have separate clocks and half-open windows', () => {
  const {send,report} = fixture();
  for (const t of [-1,100,375,499,500,767,768,900]) send('/api/v1/me',t);
  const {phases, timing, traffic} = report();
  assert.deepEqual(Object.values(phases).map(p=>p.totals.requests),[1,1,2,2,1,1]);
  assert.equal(traffic.totals.requests,8);
  assert.equal(timing.navigationToEnabledMs,20);
  assert.equal(timing.navigationToBoardMs,125);
  assert.equal(timing.playToBoardMs,25);
  assert.equal(timing.inputToSelectionMs,18);
  assert.equal(timing.backToLobbyMs,32);
  assert.equal(timing.playToCanvasMs,null);
});

test('counts repeated reads within each window, without conflating routes or queries', () => {
  const {send,report} = fixture();
  send('/api/v1/shop/catalog',12);
  send('/api/v1/shop/catalog',905);
  send('/api/v1/games?offset=1',906);
  send('/api/v1/games?offset=2',907);
  send('/api/v1/games?offset=2',908);
  send('/api/v1/me/boards',909);
  send('/api/v1/games/open',910);
  const r=report();
  assert.equal(r.phases.reopen.totals.repeats,1);
  assert.equal(r.phases.reopen.totals.optionalApi,5);
  assert.equal(r.traffic.totals.repeats,2);
  assert.equal(r.phases.selection.totals.requests,0);
  assert.equal(r.phases.reopen.byCategory.resume.requests,1);
});

test('unknown bytes, pending, failed and zero-byte responses do not imply a cache hit', () => {
  const {send,report} = fixture();
  send('/a.js',1,{bytes:0});
  send('/b.js',2,{status:null,cache:true,state:'pending'});
  send('/c.js',3,{status:null,cache:true,state:'failed'});
  send('/d.js',4,{bytes:-1});
  send('/e.js',5,{bytes:0,cache:true});
  send('/f.js',6,{bytes:17});
  const t=report().traffic.totals;
  assert.deepEqual([t.knownBytes,t.unknownBytes,t.cacheSignals,t.pending,t.failed],[17,3,1,1,1]);
});

test('expected guest 401 is distinct from failed fixture calls', () => {
  const {send,report} = fixture();
  send('/api/v1/me',1,{status:401});
  send('/api/v1/games',2,{status:401});
  send('/missing.png',3,{status:404});
  const t=report().traffic.totals;
  assert.equal(t.guest401,1);
  assert.equal(t.httpErrors,2);
});

test('observed cold-only downloads are unique and exclude API, cache and failures', () => {
  const a=fixture(), b=fixture();
  for (const f of [a,b]) f.send('/both.js',1);
  a.send('/api/v1/me',2);
  a.send('/missing.js',3,{status:404});
  a.send('/once.css',4);
  a.send('/once.css',5);
  a.send('/art.glb',6,{state:'failed'});
  b.send('/once.css',7,{cache:true,bytes:0});
  const only=coldOnlyDownloads(a.rows(),b.rows());
  assert.equal(only.totals.requests,1);
  assert.equal(only.byCategory.style.knownBytes,100);
  assert.equal(summarize(b.rows()).totals.cacheSignals,1);
});

test('only fixed categories reach reports, including when unknown paths carry identifiers', () => {
  const {send,report,rows}=fixture();
  send('/api/v1/games/private-marker?token=secret-marker',1);
  send('/user-marker.js?signature=signed-marker',2);
  const result=JSON.stringify([report(),coldOnlyDownloads(rows(),[])]);
  assert.doesNotMatch(result,/marker|127\.0\.0\.1|signature|token=|api\/v1/);
  assert.equal(report().traffic.byCategory.otherApi.requests,1);
});

test('rejects redirects, nonlocal destinations and invalid navigation clocks', () => {
  const ledger=networkLedger(origin);
  for (const url of ['https://example.invalid','http://127.0.0.1:3000','http://localhost:59123']) {
    assert.throws(()=>ledger.start({request:{url}}),/destination/);
  }
  assert.throws(()=>ledger.start({request:{url:origin},redirectResponse:{}}),/redirect/);
  assert.throws(()=>ledger.snapshot(undefined),/navigation clock/);
});

test('missing or overlapping windows are invalid, never negative or zero-filled', () => {
  for (const select of [undefined, NaN, 222, 519]) {
    assert.throws(()=>visitReport([],{...marks,select},'2d','2d',0,250),/timing/);
  }
});

test('3D asset presentation has its own warm-up span and no selection measurement', () => {
  const m={...marks, select:undefined,selectedFrame:undefined,canvas:115};
  const r=visitReport([],m,'3d','3d-royal',0,250);
  assert.equal(r.timing.canvasToAssetsFrameMs,10);
  assert.equal(r.timing.playToCanvasMs,15);
  assert.equal(r.timing.inputToSelectionMs,null);
  assert.equal(r.phases.selection,null);
});
