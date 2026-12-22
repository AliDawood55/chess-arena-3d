import {test,expect} from '@playwright/test';

const key='arena.preferences.v1';
test('section shortcuts move keyboard focus and layout persists without changing the game',async({page})=>{
  await page.goto('/');
  for(const id of ['recent-heading','board-collection-heading','mode-heading']){
    const jump=page.locator('[data-jump="'+id+'"]');
    await jump.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#'+id)).toBeFocused();
  }
  await page.click('.account-actions [data-preferences]');
  const layout=page.locator('[name=presentation]');
  await expect(layout).toHaveValue('immersive');
  await layout.selectOption('competitive');
  await page.click('#preferences button');
  await page.reload();
  await expect(page.locator('#match-screen')).toHaveAttribute('data-presentation','competitive');
  await page.selectOption('#local-mode','manual');
  await page.click('#play-local');
  const scene=page.locator('#scene');
  await expect(scene).toHaveAttribute('data-assets',/royal|fallback/,{timeout:45000});
  const canvas=scene.locator('canvas');
  await expect.poll(async()=> (await canvas.boundingBox()).width).toBeLessThan(page.viewportSize().width);
  await scene.focus();
  for(const k of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(k);
  await expect(page.locator('#sheet-moves')).toContainText('e4');
  await page.click('#match-menu');
  await page.click('#match-panel [data-preferences]');
  await layout.selectOption('immersive');
  await page.click('#preferences button');
  await expect(page.locator('#score-sheet')).toBeHidden();
  await expect(page.locator('#moves')).toContainText('e4');
  await expect.poll(async()=> (await canvas.boundingBox()).width).toBe(page.viewportSize().width);
});

for(const [width,height,language] of [[1440,900,'en'],[768,1024,'ar'],[390,844,'en'],[320,568,'ar'],[844,390,'ar']]){
  test('competitive layout '+width+' × '+height+' '+language,async({page})=>{
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.addInitScript(({key,language})=>localStorage.setItem(key,JSON.stringify({language,presentation:'competitive',view:'2d'})),{key,language});
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir',language==='ar'?'rtl':'ltr');
    await expect(page.locator('#play-online')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.click('#sign-in');
    await expect(page.locator('#email')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#sign-in')).toBeFocused();
    await page.selectOption('#local-mode','manual');
    await page.click('#play-local');
    const sheet=page.locator('#sheet-moves');
    await expect(page.locator('#sheet-empty')).toBeVisible();
    const move=async square=>page.click('[data-square='+square+']');
    await move('e2');await move('e4');
    await expect(sheet).toHaveCSS('direction','ltr');
    await expect(page.locator('#white-clock-box')).toBeEnabled();
    const row=await sheet.locator('li').elementHandle();
    await page.click('#white-clock-box');
    await move('e7');await move('e5');
    await expect(sheet).toHaveText('e4 e5');
    expect(await row.evaluate(el=>el.isConnected)).toBe(true);
    await expect(page.locator('#black-clock-box')).toBeEnabled();
    const grid=await page.locator('#flat-grid').boundingBox();
    expect(grid.width).toBeGreaterThanOrEqual(192);
    for(const selector of ['#match-menu','#score-sheet','.turn','#back-lobby','#local-actions']){
      const box=await page.locator(selector).boundingBox();
      expect(box.x>=-1&&box.y>=-1&&box.x+box.width<=width+1&&box.y+box.height<=height+1,selector).toBeTruthy();
      expect(box.x>=grid.x+grid.width||box.y>=grid.y+grid.height||box.x+box.width<=grid.x||box.y+box.height<=grid.y,selector).toBeTruthy();
    }
    await page.click('#undo');
    await expect(sheet).toHaveText('e4');
  });
}

test('competitive history yields to replay and notation stays readable',async({page})=>{
  await page.addInitScript(key=>localStorage.setItem(key,JSON.stringify({presentation:'competitive',view:'2d'})),key);
  await page.goto('/');
  await page.click('#play-local');
  for(const square of 'f2 f3 e7 e5 g2 g4 d8 h4'.split(' '))await page.click('[data-square='+square+']');
  await expect(page.locator('#sheet-moves')).toContainText('Qh4#');
  await page.click('#review');
  await expect(page.locator('#score-sheet')).toBeHidden();
  await expect(page.locator('#replay-moves [aria-current]')).toHaveText(/Qh4#/);
  for(const control of ['#replay-save','#replay-moves button:first-child','#replay-moves [aria-current]']){
    const contrast=await page.locator(control).first().evaluate(button=>{
      const luminance=color=>{
        const [r,g,b]=color.match(/\d+/g).slice(0,3).map(n=>n/255)
          .map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
        return .2126*r+.7152*g+.0722*b;
      };
      let node=button;
      while(node.parentElement&&getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)')node=node.parentElement;
      const a=luminance(getComputedStyle(button).color),b=luminance(getComputedStyle(node).backgroundColor);
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    expect(contrast,control).toBeGreaterThanOrEqual(4.5);
  }
});
