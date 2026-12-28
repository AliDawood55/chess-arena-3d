import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
import {build} from 'vite';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');
const html=await read('../../apps/web/index.html');
const packs=JSON.parse(await read('../../assets/blender/shop_catalog.json'));
const catalog={packs,welcomeGems:120};
const inventory={...catalog,owned:[],equipped:null,balance:120};
const frost={...inventory,owned:['frostborn'],equipped:'frostborn',balance:60};
const guest={signedIn:false},player={signedIn:true,id:'first'};
const publicGet='GET /api/v1/shop/catalog',privateGet='GET /api/v1/me/shop';
let browser,script;

before(async()=>{
  const [{output}]=await build({
    configFile:false,envDir:false,logLevel:'error',
    build:{write:false,lib:{name:'ShopFixture',entry:fileURLToPath(new URL('./shop-fixture.js',import.meta.url)),formats:['iife']}}
  });
  script=output[0].code;
  browser=await chromium.launch();
});
after(()=>browser?.close());

async function setup(t){
  const page=await browser.newPage({serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  await page.route('**/*',route=>route.abort());
  await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''));
  await page.addScriptTag({content:script});
  return {
    page,
    account:value=>page.evaluate(value=>{fixture.shop.setAccount(value);},value),
    refresh:()=>page.evaluate(()=>{void fixture.shop.refresh();}),
    click:selector=>page.evaluate(selector=>document.querySelector(selector).click(),selector),
    calls:()=>page.evaluate(()=>fixture.requests.map(r=>r.method+' '+r.url)),
    text:selector=>page.textContent(selector),
    reply:(index,data,status=200)=>page.evaluate(({index,data,status})=>{
      fixture.requests[index].resolve({ok:status===200,status,json:async()=>data});
    },{index,data,status})
  };
}

test('guest startup and lobby refreshes stay quiet, open and refresh share one pending read',async t=>{
  const {page,account,refresh,click,calls,reply,text}=await setup(t);
  await account(guest);
  for(let i=0;i<36;i++)await refresh();
  assert.deepEqual(await calls(),[]);
  await click('[data-shop-open]');
  await click('#shop-refresh');
  await refresh();
  await click('#shop-close');
  await click('[data-shop-open]');
  assert.deepEqual(await calls(),[publicGet]);
  await reply(0,catalog);
  assert.equal(await page.locator('.shop-card').count(),20);
  assert.equal(await text('[data-pack-id=frostborn] h3'),'Frostborn');
  await click('#shop-refresh');
  await reply(1,catalog);
  await click('#shop-close');
  await refresh();
  assert.deepEqual(await calls(),[publicGet,publicGet]);
});

test('a response delivered while closed cannot repaint or prevent a fresh open',async t=>{
  const {page,click,reply,refresh,calls,text}=await setup(t);
  await click('[data-shop-open]');
  await click('#shop-close');
  await reply(0,catalog);
  assert.equal(await page.locator('.shop-card').count(),0);
  await click('[data-shop-open]');
  await click('#shop-close');
  await reply(1,{},503);
  assert.equal(await text('#shop-status'),'');
  await refresh();
  assert.deepEqual(await calls(),[publicGet,publicGet]);
  await click('[data-shop-open]');
  await reply(2,catalog);
  assert.equal(await page.locator('.shop-card').count(),20);
});

test('Arabic failure, malformed response, retry and switching language',async t=>{
  const {page,click,reply,calls,text}=await setup(t);
  await page.evaluate(()=>fixture.setLanguage('ar'));
  await click('[data-shop-open]');
  await reply(0,{},503);
  assert.equal(await text('#shop-status'),'المتجر غير متاح. حاول مجدداً.');
  await click('#shop-refresh');
  await reply(1,{packs:[]});
  assert.equal(await page.locator('.shop-card').count(),0);
  await click('#shop-close');
  await click('[data-shop-open]');
  await reply(2,catalog);
  assert.equal(await text('#shop-status'),'');
  assert.equal(await text('[data-pack-id=frostborn] h3'),'عرش الجليد');
  await page.evaluate(()=>fixture.setLanguage('en'));
  assert.equal(await text('[data-pack-id=frostborn] h3'),'Frostborn');
  assert.deepEqual(await calls(),[publicGet,publicGet,publicGet]);
});

test('old guest responses cannot replace a new session or release its pending request',async t=>{
  const {account,click,calls,reply,text,page}=await setup(t);
  await click('[data-shop-open]');
  await account(player);
  await account(guest);
  assert.equal(await page.evaluate(()=>fixture.requests[0].signal.aborted),true);
  await reply(0,catalog);
  await reply(1,frost);
  await click('#shop-refresh');
  assert.deepEqual(await calls(),[publicGet,privateGet,publicGet]);
  assert.equal(await page.locator('.shop-card').count(),0);
  assert.equal(await text('#shop-balance'),'—');
  await reply(2,catalog);
  assert.equal(await page.locator('.shop-card').count(),20);
  assert.equal(await text('#shop-lobby-equipped'),'Original collection board');
});

test('closed authenticated inventory, equipment, account switch and logout',async t=>{
  const {page,account,refresh,reply,text,calls}=await setup(t);
  await account(player);
  await reply(0,frost);
  assert.equal(await text('#shop-lobby-equipped'),'Frostborn');
  await refresh();
  await account({...player,id:'second'});
  await reply(2,inventory);
  await reply(1,frost);
  assert.equal(await text('#shop-balance'),'120');
  await refresh();
  await account(guest);
  await reply(3,frost);
  await refresh();
  assert.deepEqual(await calls(),Array(4).fill(privateGet));
  assert.equal(await text('#shop-balance'),'—');
  assert.deepEqual(await page.evaluate(()=>fixture.equipped),[null,'frostborn',null,null,null]);
});

test('purchase, queued refresh, equip and restore stay authenticated',async t=>{
  const {page,account,click,reply,calls,text,refresh}=await setup(t);
  const action='[data-pack-id=frostborn] button';
  await account(player);
  await reply(0,inventory);
  await click('[data-shop-open]');
  await reply(1,inventory);
  await click(action);
  await click('#shop-confirm-buy');
  await refresh();
  assert.deepEqual(await calls(),[privateGet,privateGet,'POST /api/v1/me/shop/buy']);
  const purchased={...frost,equipped:null};
  await reply(2,purchased);
  await reply(3,purchased);
  assert.equal(await text('#shop-balance'),'60');
  await click(action);
  await reply(4,frost);
  assert.equal(await text(action),'Equipped');
  await click('#shop-classic');
  await reply(5,purchased);
  assert.equal(await text('#shop-lobby-equipped'),'Original collection board');
  assert.deepEqual((await calls()).slice(3),[privateGet,'POST /api/v1/me/shop/equip','POST /api/v1/me/shop/equip']);
  assert.deepEqual(await page.evaluate(()=>fixture.requests.filter(r=>r.body).map(r=>JSON.parse(r.body).packId)),
    ['frostborn','frostborn',null]);
});
