const optional = new Set(['shop', 'collection', 'history']);
const api = new Map([
  ['/me', 'session'], ['/shop/catalog', 'shop'], ['/me/shop', 'shop'],
  ['/me/boards', 'collection'], ['/games', 'history'], ['/games/open', 'resume'],
  ['/auth/social/providers', 'providers'], ['/competitions/monthly', 'tournament'],
  ['/me/progression', 'progression'], ['/leaderboard', 'leaderboard'],
]);

export function category(path) {
  if (path.startsWith('/api/v1/')) return api.get(path.slice(7)) ?? 'otherApi';
  if (path.startsWith('/models/shop/')) return 'shopArt';
  if (path.startsWith('/models/royal/')) return 'royalArt';
  if (path.startsWith('/engine/')) return 'engine';
  if (path === '/' || path === '/index.html') return 'document';
  if (path.endsWith('.js')) return 'script';
  if (path.endsWith('.css')) return 'style';
  if (/\.(png|webp|svg|ico)$/.test(path)) return 'image';
  return 'otherStatic';
}

// Keep exact request identities only in memory. Never serialize a network event.
export function networkLedger(origin) {
  const rows = [], inflight = new Map();
  return {
    start({requestId, timestamp, request, redirectResponse}) {
      const url = new URL(request.url);
      if (['blob:', 'data:'].includes(url.protocol)) return;
      if (url.origin !== origin || !['http:'].includes(url.protocol) || redirectResponse) {
        throw Error('Unexpected destination or redirect');
      }
      const row = {
        key: request.method + ' ' + url.pathname + url.search,
        group: category(url.pathname), api: url.pathname.startsWith('/api/'),
        time: timestamp * 1000, status: null, cached: false, bytes: null, state: 'pending',
      };
      rows.push(row);
      inflight.set(requestId, row);
    },
    cached({requestId}) {
      const r = inflight.get(requestId);
      if (r) r.cached = true;
    },
    response({requestId, response}) {
      const r = inflight.get(requestId);
      if (!r) return;
      r.status = response.status;
      if (response.fromDiskCache) r.cached = true;
    },
    finish({requestId, encodedDataLength}, failed = false) {
      const r = inflight.get(requestId);
      if (!r) return;
      inflight.delete(requestId);
      r.state = failed ? 'failed' : 'finished';
      if (!failed && Number.isSafeInteger(encodedDataLength) && encodedDataLength >= 0) {
        r.bytes = encodedDataLength;
      }
    },
    // Performance.getMetrics NavigationStart and Network timestamps share a monotonic clock.
    snapshot(navigationStart) {
      if (!(Number.isFinite(navigationStart) && navigationStart > 0)) throw Error('No navigation clock');
      return rows.map(r => ({...r, time: r.time - navigationStart * 1000}));
    },
  };
}

function counters() {
  return {requests:0, apiRequests:0, optionalApi:0, repeats:0, knownBytes:0,
    unknownBytes:0, cacheSignals:0, pending:0, failed:0, httpErrors:0, guest401:0};
}

function count(t, row, repeat) {
  t.requests++;
  if (row.api) t.apiRequests++;
  if (optional.has(row.group)) t.optionalApi++;
  if (repeat) t.repeats++;
  if (row.bytes === null) t.unknownBytes++;
  else t.knownBytes += row.bytes;
  if (row.state === 'pending') t.pending++;
  if (row.state === 'failed') t.failed++;
  if (row.state === 'finished' && row.cached && row.status !== null) t.cacheSignals++;
  if (row.group === 'session' && row.status === 401) t.guest401++;
  else if (row.status >= 400) t.httpErrors++;
}

export function summarize(rows, start = -Infinity, end = Infinity) {
  const seen = new Set(), totals = counters(), byCategory = {};
  for (const row of rows) {
    if (!(row.time >= start && row.time < end)) continue;
    const repeat = seen.has(row.key);
    seen.add(row.key);
    count(totals, row, repeat);
    count(byCategory[row.group] ??= counters(), row, repeat);
  }
  return {totals, byCategory};
}

export function coldOnlyDownloads(cold, repeat) {
  const downloads = rows => rows.filter(r => r.state === 'finished' && !r.api &&
    !r.cached && r.status >= 200 && r.status < 300 && r.bytes > 0);
  const warm = new Set(downloads(repeat).map(r => r.key));
  const first = new Map(downloads(cold).map(r => [r.key, r]));
  return summarize([...first.values()].filter(r => !warm.has(r.key)));
}

export function elapsed(start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
    throw Error('Missing or reversed browser timing');
  }
  return Math.round((end - start) * 10) / 10;
}

export function visitReport(rows, m, view, renderer, pageErrors, tailMs) {
  const cuts = [m.home, m.play, m.boardFrame, m.boardFrame + tailMs];
  if (view === '2d') cuts.push(m.select, m.selectedFrame, m.selectedFrame + tailMs);
  cuts.push(m.back, m.reopenedFrame, m.end);
  for (let i = 1; i < cuts.length; i++) elapsed(cuts[i-1], cuts[i]);
  const phases = {
    lobby: summarize(rows,-Infinity,m.play),
    opening: summarize(rows,m.play,m.boardFrame + tailMs),
    idle: summarize(rows,m.boardFrame + tailMs,m.select ?? m.back),
    selection: view === '2d' ? summarize(rows,m.select,m.selectedFrame + tailMs) : null,
    afterSelection: view === '2d' ? summarize(rows,m.selectedFrame + tailMs,m.back) : null,
    reopen: summarize(rows,m.back,m.end),
  };
  const timing = {
    navigationToEnabledMs:elapsed(0,m.home), navigationToBoardMs:elapsed(0,m.boardFrame),
    playToBoardMs:elapsed(m.play,m.boardFrame), backToLobbyMs:elapsed(m.back,m.reopenedFrame),
    inputToSelectionMs:view === '2d' ? elapsed(m.select,m.selectedFrame) : null,
    playToCanvasMs:view === '3d' && renderer !== '2d-fallback' ? elapsed(m.play,m.canvas) : null,
    canvasToAssetsFrameMs:view === '3d' && renderer !== '2d-fallback' ? elapsed(m.canvas,m.boardFrame) : null,
    idleBeforeSelectionMs:view === '2d' ? elapsed(m.boardFrame + tailMs,m.select) : null,
  };
  return {renderer, timing, pageErrors, traffic:summarize(rows), phases};
}
