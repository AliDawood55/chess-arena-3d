import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const cell=(page,square)=>page.locator('#flat-grid [data-square="'+square+'"]');
const settings='.account-actions [data-preferences]';
async function chooseArabic(page){
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await page.locator(settings).click();
  await page.selectOption('[name=language]','ar');
  await page.selectOption('[name=view]','2d');
  await page.getByRole('button',{name:'تم',exact:true}).click();
  await expect(page.locator(settings)).toBeFocused();
}
async function move(page,from,to){
  await cell(page,from).click();
  await cell(page,to).click();
}

test('Arabic persists, localizes account controls and restores focus',async({page})=>{
  await chooseArabic(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang','ar');
  await expect(page.locator('html')).toHaveAttribute('dir','rtl');
  await expect(page.locator(settings)).toHaveAccessibleName('تفضيلات اللعب');
  await expect(page.locator('#account-name')).toHaveText('لاعب ضيف');
  await page.locator('#sign-up').click();
  await expect(page.getByLabel('اسم المستخدم')).toBeFocused();
  await expect(page.locator('#email')).toHaveAttribute('dir','ltr');
  await page.locator('#auth-submit').click();
  expect(await page.locator('#username').evaluate(input=>input.validationMessage)).toContain('حرفًا لاتينيًا');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sign-up')).toBeFocused();
  await page.click('#board-collection-open');
  await expect(page.locator('#collection-preview-title')).toHaveText('العاج الملكي');
  await page.keyboard.press('Escape');
  await page.click(settings);
  await page.selectOption('[name=language]','en');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir','ltr');
  await expect(page.locator('#play-local')).toHaveAccessibleName('Play locally');
});

test('Arabic preserves keyboard moves, clock ownership and live match state',async({page})=>{
  await chooseArabic(page);
  await page.selectOption('#local-mode','manual');
  await page.click('#play-local');
  await expect(page.locator('#flat-grid button').first()).toHaveAttribute('data-square','a8');
  await expect(cell(page,'e2')).toHaveAccessibleName(/بيدق أبيض/);
  await cell(page,'e2').focus();
  for(const key of ['Enter','ArrowUp','ArrowUp'])await page.keyboard.press(key);
  await expect(cell(page,'e4')).toBeFocused();
  await expect(cell(page,'e4')).toHaveAccessibleName(/وجهة قانونية/);
  await page.keyboard.press('Enter');
  const white=page.locator('#white-clock-box'),black=page.locator('#black-clock-box');
  await expect(white).toBeEnabled();
  await expect(black).toBeDisabled();
  await expect(white).toHaveAccessibleName(/الأبيض.*اضغط/);
  await expect(page.locator('#clock-status')).toHaveText('الأبيض — اضغط ساعتك');
  await expect(page.locator('#white-clock')).toHaveAttribute('aria-live','off');
  await white.press('Enter');
  await expect(cell(page,'e4')).toBeFocused();
  await expect(page.locator('#clock-status')).toHaveText('ساعة الأسود تعمل');
  await move(page,'e7','e5');
  await expect(black).toBeEnabled();
  await expect(white).toBeDisabled();
  await page.click('#match-menu');
  await expect(page.locator('#moves')).toHaveCSS('direction','ltr');
  await expect(page.locator('#moves')).toHaveText('e4 e5');
  await page.click('#match-panel [data-preferences]');
  await page.selectOption('[name=language]','en');
  await page.keyboard.press('Escape');
  await expect(page.locator('#match-panel [data-preferences]')).toBeFocused();
  await expect(page.locator('#match-title')).toHaveText('Local match');
  await page.keyboard.press('Escape');
  await expect(page.locator('#match-menu')).toBeFocused();
  await expect(black).toHaveAccessibleName(/Black.*press/);
  await black.click();
  await expect(page.locator('#turn-chip')).toHaveText('White to move');
  await expect(cell(page,'e5')).toHaveAccessibleName('e5, Black pawn');
});

test('Arabic result actions preserve PGN and board review with reduced motion',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await chooseArabic(page);
  await page.click('#play-local');
  for(const uci of ['f2f3','e7e5','g2g4','d8h4'])await move(page,uci.slice(0,2),uci.slice(2));
  await expect(page.getByRole('dialog',{name:'فاز الأسود'})).toBeVisible();
  await expect(page.locator('#result-reason')).toHaveText('كش مات.');
  await expect(page.locator('.result-crown')).toHaveCSS('animation-name','none');
  await expect(page.locator('#again')).toHaveText('العب مجددًا');
  await expect(page.locator('#choose-new')).toHaveText('مباراة جديدة');
  await expect(page.locator('#result-home')).toHaveText('الرئيسية');
  const download=page.waitForEvent('download');
  await page.click('#result-pgn');
  expect(await readFile(await (await download).path(),'utf8')).toContain('Qh4#');
  await page.click('#review');
  await expect(cell(page,'h4')).toBeFocused();
  await expect(cell(page,'h4')).toHaveAccessibleName(/وزير أسود/);
});

test('RTL lobby, clocks, controls and trays fit desktop, tablet and phones',async({page})=>{
  const sizes=[[1366,850],[768,1024],[390,844],[844,390],[320,568]];
  await chooseArabic(page);
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.selectOption('#local-mode','manual');
  await page.click('#play-local');
  await move(page,'e2','e4');
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    const boxes=[];
    for(const selector of ['#flat-grid','.flat-capture-tray:first-child','.flat-capture-tray:last-child','#white-clock-box','#black-clock-box','#match-menu','#back-lobby','#local-actions']){
      const box=await page.locator(selector).boundingBox();
      expect(box,selector).toBeTruthy();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width);
      expect(box.y+box.height).toBeLessThanOrEqual(height);
      for(const other of boxes){
        const overlap=Math.min(box.x+box.width,other.x+other.width)>Math.max(box.x,other.x)
          &&Math.min(box.y+box.height,other.y+other.height)>Math.max(box.y,other.y);
        expect(overlap,selector+' overlaps '+other.selector+' at '+width).toBe(false);
      }
      boxes.push({...box,selector});
    }
    expect(await page.locator('#white-seat,#black-seat').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1))).toBe(true);
  }
});

test('physical clock relabels once and 3D keys keep chess directions in Arabic',async({page})=>{
  await page.setViewportSize({width:1280,height:800});
  await page.goto('/');
  await page.selectOption('#local-mode','manual');
  await page.click('#play-local');
  const scene=page.locator('#scene');
  await expect(scene).toHaveAttribute('data-clock-uploads','2',{timeout:45000});
  await page.click('#match-menu');
  await page.click('#match-panel [data-preferences]');
  await page.selectOption('[name=language]','ar');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(scene).toHaveAttribute('data-clock-uploads','4');
  await expect(page.locator('#match-menu')).toBeFocused();
  await expect(scene).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  // Reproduce a queued close event arriving after the user moves focus.
  // Keep the ordinary dialog return-to-menu assertion above as well.
  await page.click('#match-menu');
  await page.evaluate(async()=>{
    const panel=document.getElementById('match-panel');
    const closed=new Promise(resolve=>panel.addEventListener('close',resolve,{once:true}));
    panel.close();
    document.getElementById('scene').focus({preventScroll:true});
    await closed;
  });
  await expect(scene).toBeFocused();
  await scene.press('Enter');
  await expect(scene).toBeFocused();
  await expect(page.locator('#square-info')).toContainText('بيدق أبيض');
  for(const key of ['ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
  await expect(page.locator('#moves')).toHaveText('e4');
  await expect(scene).toHaveAttribute('data-motion','idle',{timeout:30000});
  await expect(page.locator('#white-clock-box')).toBeEnabled();
  await expect(page.locator('#black-clock-box')).toBeDisabled();
  await page.locator('#white-clock-box').press('Enter');
  await expect(scene).toBeFocused();
  await expect(page.locator('#turn-chip')).toHaveText('الدور للأسود');
});
