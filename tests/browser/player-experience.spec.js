import {test,expect} from '@playwright/test';

for(const language of ['en','ar']){
 test('all four game choices fit the first phone screen in '+language,async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:320,height:568});
  await page.goto('/');
  await expect(page.locator('#play-friend')).toBeEnabled();
  if(language==='ar')await page.click('#language-switch');
  await expect(page.locator('#lobby-stats')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('lang',language);
  for(const [width,height] of [[320,568],[390,844],[1366,768]]){
   await page.setViewportSize({width,height});
   for(const id of ['play-ai','play-local','hero-play','play-friend']){
    await expect(page.locator('#'+id)).toBeInViewport({ratio:1});
   }
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.locator('#hero-play').press('Enter');
  await expect(page.locator('#online-heading')).toBeFocused();
  await expect(page.locator('#public-time-hint')).toBeVisible();
  await expect(page.locator('#ranked-access')).toBeHidden();
  await page.selectOption('#public-competition','ranked');
  await expect(page.locator('#ranked-access')).toBeVisible();
  await page.selectOption('#public-time-control','3+2');
  await expect(page.locator('#public-time-hint')).toContainText(language==='ar'?'ثانيتان':'2 seconds');
  await page.click('#play-online');
  await expect(page.locator('#account-dialog')).toBeVisible();
  await expect(page.locator('#online-search-dialog')).toBeHidden();
 });
}

test('quick settings persist and the game uses the selected clock and difficulty',async({page})=>{
 await page.goto('/');
 await page.click('#language-switch');
 await page.click('[data-view-choice="2d"]');
 await page.check('#show-history');
 await page.reload();
 await expect(page.locator('html')).toHaveAttribute('dir','rtl');
 await expect(page.locator('[data-view-choice="2d"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('#show-history')).toBeChecked();
 await page.selectOption('#lobby-difficulty','easy');
 await page.selectOption('#local-mode','manual');
 await page.selectOption('#local-preset','15+10');
 await expect(page.locator('#ai-summary')).toContainText('سهل');
 await expect(page.locator('#local-summary')).toContainText('15+10');
 await page.click('#start-training');
 await expect(page.locator('#difficulty')).toHaveValue('easy');
 await expect(page.locator('#flat-grid')).toBeVisible();
 await expect(page.locator('#score-sheet')).toBeVisible();
 await page.click('[data-square=e2]');await page.click('[data-square=e4]');
 await expect(page.locator('#white-clock-box')).toBeEnabled();
 await expect(page.locator('#sheet-moves')).toHaveText('e4');
 page.once('dialog',d=>d.accept());
 await page.click('#back-lobby');
 await page.click('.account-actions [data-preferences]');
 await page.selectOption('[name=presentation]','immersive');
 await page.selectOption('[name=view]','3d');
 await page.selectOption('[name=language]','en');
 await page.keyboard.press('Escape');
 await expect(page.locator('#show-history')).not.toBeChecked();
 await expect(page.locator('[data-view-choice="3d"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('#language-switch')).toHaveText('العربية');
});

test('result summary reflects captures and resets for a draw in the next game',async({page})=>{
 await page.setViewportSize({width:320,height:568});
 await page.goto('/');
 await page.click('#language-switch');
 await page.click('[data-view-choice="2d"]');
 await page.click('#start-together');
 async function play(moves){
  for(const move of moves.split(' ')){
   await page.click('[data-square='+move.slice(0,2)+']');
   await page.click('[data-square='+move.slice(2)+']');
  }
  await expect(page.locator('#result-dialog')).toBeVisible();
 }
 await play('e2e4 e7e5 d1h5 b8c6 f1c4 g8f6 h5f7');
 await expect(page.locator('#result-score')).toHaveText('1–0');
 await expect(page.locator('#result-last')).toHaveText('4. Qxf7#');
 await expect(page.locator('#result-captures')).toHaveText('1');
 await page.click('#again');
 await play('g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8');
 await expect(page.locator('#result-score')).toHaveText('½–½');
 await expect(page.locator('#result-reason')).toContainText('ثلاث مرات');
 await expect(page.locator('#result-captures')).toHaveText('0');
 await expect(page.locator('#result-last')).toHaveText('4... Ng8');
 await expect(page.locator('#result-summary')).toBeInViewport({ratio:1});
});
