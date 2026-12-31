import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { startSite } from './server.mjs';
import { coldOnlyDownloads, networkLedger, visitReport } from './metrics.mjs';

const viewport = {width: 1440, height: 900};
const tailMs = 250;
const square = '#flat-grid button[data-square="e2"]';

// Runs in the page. All marks are relative to this document's navigation.
// No runner/locator wait is included in the pointer-to-presentation spans.
function observe({language, view, square}) {
  localStorage.setItem('arena.preferences.v1', JSON.stringify({language, view, mute:true}));
  const marks = window.__arenaMarks = {};
  const visible = node => node?.checkVisibility({visibilityProperty:true, opacityProperty:true})
    && node.offsetWidth > 0 && node.offsetHeight > 0;
  function watch(name, ready) {
    const next = () => {
      if (!ready()) return requestAnimationFrame(next);
      marks[name] = performance.now();
      requestAnimationFrame(() => {
        if (ready()) marks[name + 'Frame'] = performance.now();
        else next();
      });
    };
    requestAnimationFrame(next);
  }
  const home = () => {
    const button = document.querySelector('#play-local');
    return document.documentElement.lang === language && visible(button) && !button.disabled;
  };
  document.addEventListener('DOMContentLoaded', () => watch('home', home), {once:true});
  document.addEventListener('pointerdown', event => {
    if (event.target.closest('#play-local')) {
      marks.play = event.timeStamp;
      watch('board', () => {
        const screen = document.querySelector('#match-screen');
        if (screen.dataset.rendererState === 'fallback') return true;
        if (screen.dataset.view !== view || screen.dataset.rendererState !== 'ready') return false;
        if (view === '3d') {
          if (!visible(document.querySelector('#scene canvas'))) return false;
          marks.canvas ??= performance.now();
          return ['royal','fallback'].includes(document.querySelector('#scene').dataset.assets);
        }
        const e2 = document.querySelector(square);
        return visible(e2) && !e2.disabled && e2.querySelector('.flat-glyph').textContent.length > 0 &&
          document.querySelectorAll('#flat-grid button[data-square]').length === 64;
      });
    } else if (event.target.closest(square)) {
      marks.select = event.timeStamp;
      watch('selected', () => {
        const e2 = document.querySelector(square);
        return visible(e2) && e2.classList.contains('flat-selected') && e2.getAttribute('aria-pressed') === 'true';
      });
    } else if (event.target.closest('#back-lobby')) {
      marks.back = event.timeStamp;
      watch('reopened', home);
    }
  }, true);
}

async function visit(context, origin, language, view) {
  const page = await context.newPage();
  const ledger = networkLedger(origin);
  const cdp = await context.newCDPSession(page);
  let unexpected = false, pageErrors = 0;
  page.on('pageerror', () => pageErrors++);
  cdp.on('Network.requestWillBeSent', event => {
    try { ledger.start(event); } catch { unexpected = true; }
  });
  cdp.on('Network.requestServedFromCache', ledger.cached);
  cdp.on('Network.responseReceived', ledger.response);
  cdp.on('Network.loadingFinished', event => ledger.finish(event));
  cdp.on('Network.loadingFailed', event => ledger.finish(event,true));
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  await page.addInitScript(observe, {language,view,square});
  const waitFor = async name => {
    await page.waitForFunction(name => Number.isFinite(window.__arenaMarks?.[name + 'Frame']),
      name, {timeout:45000});
    // Fixed observation tail; time waiting here does not define the end of a measured span.
    await page.waitForFunction(({name, tailMs}) => performance.now() >= window.__arenaMarks[name + 'Frame'] + tailMs,
      {name,tailMs});
  };
  try {
    await page.goto(origin, {waitUntil:'domcontentloaded'});
    await waitFor('home');
    expect(await page.locator('html').getAttribute('dir')).toBe(language === 'ar' ? 'rtl' : 'ltr');
    await page.locator('#play-local').click({timeout:15000});
    await waitFor('board');
    const renderer = await page.evaluate(() => {
      const screen = document.querySelector('#match-screen');
      if (screen.dataset.rendererState === 'fallback') return '2d-fallback';
      if (screen.dataset.view === '2d') return '2d';
      return document.querySelector('#scene').dataset.assets === 'royal' ? '3d-royal' : '3d-fallback';
    });
    if (view === '2d') {
      // Observe a quiet board separately from the selection window.
      await page.waitForFunction(delay => performance.now() >= window.__arenaMarks.boardFrame + 2 * delay, tailMs);
      await page.locator(square).click({timeout:15000});
      await waitFor('selected');
    }
    await page.locator('#back-lobby').click({timeout:15000});
    await waitFor('reopened');
    const m = await page.evaluate(() => ({...window.__arenaMarks, end:performance.now()}));
    const {metrics} = await cdp.send('Performance.getMetrics');
    const rows = ledger.snapshot(metrics.find(v => v.name === 'NavigationStart')?.value)
      .filter(row => row.time < m.end);
    if (unexpected) throw Error('Unexpected network destination or redirect');
    return {rows, report:visitReport(rows,m,view,renderer,pageErrors,tailMs)};
  } finally {
    await page.close();
  }
}

for (const language of ['ar','en']) {
  for (const view of ['2d','3d']) {
    test(language + ' guest ' + view, async ({browser}, info) => {
      test.skip(view === '3d' && process.env.ARENA_MEASURE_3D !== '1', 'Optional renderer warm-up');
      const site = await startSite();
      try {
        const context = await browser.newContext({viewport, locale:language, serviceWorkers:'block',
          acceptDownloads:false, permissions:[]});
        try {
          const cold = await visit(context,site.origin,language,view);
          const repeat = await visit(context,site.origin,language,view);
          const html = await readFile(new URL('../../apps/web/dist/index.html', import.meta.url));
          const report = {
            format:1, entryHtmlSha256:createHash('sha256').update(html).digest('hex'),
            trial:info.repeatEachIndex + 1, scenario:'local-built-web-guest-fixtures', language, view, viewport,
            environment:{browser:'chromium', version:browser.version(), platform:process.platform, node:process.version,
              device:'headless desktop, simulated viewport', gpu:'SwiftShader requested, GPU time unavailable',
              mobile:'not measured', cache:'new context then new page in same context, service workers blocked'},
            observationTailMs:tailMs, presentation:'two animation callbacks, not physical paint',
            cold:cold.report, repeat:repeat.report, coldOnly:coldOnlyDownloads(cold.rows,repeat.rows),
          };
          await writeFile(info.outputPath('baseline.json'), JSON.stringify(report,null,2) + '\n');
          for (const visit of ['cold','repeat']) {
            const sample = report[visit];
            console.log(language, visit, sample.renderer, sample.timing, sample.traffic.totals);
            expect(sample.pageErrors).toBe(0);
            expect(sample.traffic.byCategory.document?.requests).toBe(1);
            expect(sample.traffic.totals.httpErrors).toBe(0);
            expect(sample.traffic.totals.failed).toBe(0);
            expect(sample.renderer).toBe(view === '2d' ? '2d' : '3d-royal');
          }
        } finally { await context.close(); }
      } finally { site.close(); }
    });
  }
}
