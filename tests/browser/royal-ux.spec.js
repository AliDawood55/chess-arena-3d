import {test,expect} from '@playwright/test';
const square=(page,id)=>page.locator('#flat-grid [data-square="'+id+'"]');
async function play(page,moves){
 for(const move of moves.split(' ')){
   await square(page,move.slice(0,2)).click();
   await square(page,move.slice(2)).click();
 }
}
async function setup(page){
 await page.goto('/');
 await page.locator('.account-actions [data-preferences]').click();
 await page.selectOption('[name=view]','2d');
 await page.uncheck('[name=hints]');
 await page.keyboard.press('Escape');
 await page.reload();
}
test('hidden hints persist, legal play ends in mate and supports review and replay',async({page})=>{
 await setup(page);
 await page.click('#play-local');
 await expect(page.locator('#match-clocks')).toBeHidden();
 await expect(page.locator('#seats')).toBeVisible();
 await expect(page.locator('.flat-file')).toHaveCount(8);
 await square(page,'f2').click();
 await expect(page.locator('.flat-legal')).toHaveCount(0);
 await square(page,'f5').click();
 await expect(page.locator('#count')).toHaveText('0');
 await square(page,'f3').click();
 await play(page,'e7e5 g2g4 d8h4');
 await expect(page.locator('#result-title')).toHaveText('Black wins');
 await expect(page.locator('#result-reason')).toContainText('Checkmate');
 await page.screenshot({path:'test-results/royal-result.png'});
 const download=page.waitForEvent('download');
 await page.click('#result-pgn');
 expect((await download).suggestedFilename()).toContain('.pgn');
 await page.click('#review');
 await page.click('#undo');
 await play(page,'d8h4');
 await page.click('#again');
 await expect(page.locator('#count')).toHaveText('0');
 await play(page,'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8');
 await expect(page.locator('#result-title')).toHaveText('Draw');
 await page.click('#choose-new');
 await expect(page.locator('#mode-heading')).toBeFocused();
});
test('manual handoff blocks the next move and automatic mode switches on play',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await setup(page);
 await page.selectOption('#local-mode','manual');
 await page.selectOption('#local-preset','3+0');
 await page.click('#play-local');
 await expect(page.locator('.clock-press-ready')).toHaveCount(0);
 await play(page,'e2e4');
 await expect(page.locator('#white-clock-box')).toBeEnabled();
 await expect(page.locator('#black-clock')).toHaveText('3:00');
 await play(page,'e7e5');
 await expect(page.locator('#count')).toHaveText('1');
 expect((await page.locator('.turn').boundingBox()).y).toBeGreaterThanOrEqual(0);
 await page.screenshot({path:'test-results/royal-manual.png'});
 await page.click('#white-clock-box');
 await expect(page.locator('#black-clock-box')).toHaveClass(/clock-running/);
 await page.click('#undo');
 await page.click('#back-lobby');
 await page.selectOption('#local-mode','automatic');
 await page.click('#play-local');
 await play(page,'e2e4');
 await expect(page.locator('#black-clock-box')).toHaveClass(/clock-running/);
 await expect(page.locator('#white-clock-box')).toBeDisabled();
});
test('3D frame has no floating letters and hints can be disabled',async({page})=>{
 await page.goto('/');
 await page.click('.account-actions [data-preferences]');
 await page.uncheck('[name=hints]');
 await page.keyboard.press('Escape');
 await page.selectOption('#local-mode','automatic');
 await page.click('#play-local');
 await page.waitForSelector('#scene[data-assets=royal],#scene[data-assets=fallback]');
 await page.focus('#scene');
 await page.keyboard.press('Enter');
 await expect(page.locator('.target:visible')).toHaveCount(0);
 await expect(page.locator('.annotations')).toHaveText('');
 await page.screenshot({path:'test-results/royal-frame.png'});
});

test('local flag fall ends the game and freezes the board',async({page})=>{
 await page.clock.install();
 await setup(page);
 await page.selectOption('#local-mode','automatic');
 await page.selectOption('#local-preset','3+0');
 await page.click('#play-local');
 await play(page,'e2e4');
 await page.clock.fastForward(181000);
 await expect(page.locator('#result-title')).toHaveText('White wins');
 await expect(page.locator('#black-clock')).toHaveText('0:00');
 await page.click('#review');
 await play(page,'e7e5');
 await expect(page.locator('#count')).toHaveText('1');
});
