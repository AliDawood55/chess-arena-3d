import {test,expect} from '@playwright/test';

test('older WebView abort helpers absent: guest API and local 2D remain usable',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(AbortSignal,'timeout',{configurable:true,value:undefined});
  Object.defineProperty(AbortSignal,'any',{configurable:true,value:undefined});
  localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',mute:true}));
 });
 const me=page.waitForResponse(r=>r.url().endsWith('/api/v1/me'));
 await page.goto('/');
 expect((await me).status()).toBe(401);
 await expect(page.locator('#sign-in')).toBeVisible();
 // Exercise the actual transport under Vite, without extra accounts.
 const result=await page.evaluate(async()=>{
  const {apiFetch,requestDeadline}=await import('/src/api-client.js');
  const response=await apiFetch('/me',{timeoutMs:5000});
  const controller=new AbortController();
  const signal=requestDeadline(1000,controller.signal);
  controller.abort();
  return {status:response.status,aborted:signal.aborted};
 });
 expect(result).toEqual({status:401,aborted:true});
 await page.click('#play-local');
 await page.click('[data-square=e2]');
 await page.click('[data-square=e4]');
 await expect(page.locator('#moves')).toContainText('e4');
});
