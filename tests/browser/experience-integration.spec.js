import {test,expect} from '@playwright/test';

// Integration of Codex's responsive design with generated journey controls.
// Guests only: do not consume registration or credential-mutation quotas.
for(const [width,height,language] of [[320,568,'ar'],[844,390,'en']]){
 test('generated account recovery and search help fit '+width+'x'+height+' '+language,async({page})=>{
  await page.setViewportSize({width,height});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(language=>localStorage.setItem('arena.preferences.v1',JSON.stringify({language,view:'2d',presentation:'competitive'})),language);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir',language==='ar'?'rtl':'ltr');
  await expect(page.locator('#public-time-hint')).toBeVisible();
  await expect(page.locator('#public-time-hint')).toContainText(language==='ar'?'نظام الوقت نفسيهما':'same match type and time control');
  await page.locator('#public-time-control').selectOption('15+10');
  await expect(page.locator('#public-time-hint')).toContainText(language==='ar'?'15 دقيقة':'15 minutes');
  const ids=await page.locator('[id]').evaluateAll(nodes=>nodes.map(node=>node.id));
  expect(new Set(ids).size).toBe(ids.length);
  await page.locator('#sign-in').click();
  await page.locator('#account-forgot-password').click();
  const dialog=page.locator('#account-reset-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(language==='ar'?'استعادة حسابك':'Recover your account');
  await expect(dialog).toHaveAccessibleDescription(language==='ar'?/رمزًا خاصًا/:/private one-time token/);
  await expect(page.locator('#account-reset-email')).toBeFocused();
  await expect(dialog.getByRole('textbox',{name:language==='ar'?'البريد الإلكتروني لاستعادة الحساب':'Email for account recovery',exact:true})).toBeFocused();
  await page.locator('#account-reset-use-token').click();
  await expect(page.locator('#account-reset-confirm-form')).toBeVisible();
  await expect(page.locator('#account-reset-token')).toBeFocused();
  const bounds=await dialog.boundingBox();
  expect(bounds.x>=-1&&bounds.y>=-1&&bounds.x+bounds.width<=width+1&&bounds.y+bounds.height<=height+1).toBe(true);
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  // A disposable, invalid token must not be submitted just by entering it.
  let writes=0;
  page.on('request',request=>{if(request.url().includes('/api/v1/auth/password/reset/'))writes++;});
  await page.locator('#account-reset-token').fill('0'.repeat(64));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#account-reset-token')).toHaveValue('');
  await expect(page.locator('#account-dialog')).toBeVisible();
  await expect(page.locator('#account-forgot-password')).toBeFocused();
  expect(writes).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#sign-in')).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 });
}
