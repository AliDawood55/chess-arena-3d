import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {Chess} from 'chess.js';
const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
test('collection locks previews, persists equipped boards and applies them to both renderers',async({page})=>{
 await page.goto('/');await page.locator('#board-collection-open').click();
 await expect(page.locator('#board-collection-sign-in')).toBeVisible();
 await expect(page.locator('#board-collection-grid [data-board-id]')).toHaveCount(1);
 await page.locator('#board-collection-close').click();
 const suffix=randomUUID().slice(0,8),username='Board_'+suffix;
 const response=await page.context().request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:{username,email:'board_'+suffix+'@example.test',password:'test-only-collection-password-123'}});
 expect(response.status()).toBe(201);
 const user=await response.json(),pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 let gameId;
 try{
  await page.reload();await expect(page.locator('#account-name')).toHaveText(username);
  await page.locator('#board-collection-open').click();
  await expect(page.locator('#board-collection-grid [data-board-id]')).toHaveCount(10);
  await expect(page.locator('[data-board-id="emerald-palace"]')).toBeDisabled();
  await expect(page.locator('#board-collection-next')).toContainText('100 XP');
  await page.locator('#board-collection-close').click();
  // Test-only trusted XP fixture in the isolated CI database, not a public API.
  const opponent=randomUUID(),fen=new Chess().fen();gameId=randomUUID();
  await pool.query('INSERT INTO users(id,username,username_normalized,email,password_hash) VALUES($1,$2,$3,$4,$5)',[opponent,'Fixture_'+suffix,'fixture_'+suffix,'fixture_'+suffix+'@example.test','test-only-disabled-password-hash']);
  try{
   await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,result,reason,ended_at) VALUES($1,$2,$3,'finished',$4,$4,'ranked',true,'1-0','resign',now())",[gameId,user.id,opponent,fen]);
   await pool.query('INSERT INTO game_settlements(game_id) VALUES($1)',[gameId]);
   await pool.query('INSERT INTO reward_events(game_id,user_id,xp,coins) VALUES($1,$2,600,0)',[gameId,user.id]);
   await page.locator('#board-collection-open').click();
   await expect(page.locator('[data-board-id="emerald-palace"]')).toBeEnabled();
   await expect(page.locator('[data-board-id="golden-crown"]')).toBeDisabled();
   await page.locator('[data-board-id="emerald-palace"]').click();
   await expect(page.locator('#board-collection-status')).toHaveText('Emerald Palace equipped.');
   await expect(page.locator('[data-board-id="emerald-palace"]')).toHaveAttribute('aria-pressed','true');
   await page.screenshot({path:'test-results/board-collection.png'});
   await page.locator('#board-collection-close').click();
   await page.reload();
   await expect(page.locator('#board-equipped-name')).toHaveText('Emerald Palace');
   await page.locator('.account-actions [data-preferences]').click();
   await page.locator('#preferences [name=view]').selectOption('2d');
   await page.locator('#preferences button').click();
   await page.locator('#play-local').click();
   await expect(page.locator('#flat-scene')).toHaveAttribute('data-board-theme','emerald-palace');
   await expect(page.locator('#flat-grid [data-square=e4]')).toHaveCSS('background-color','rgb(237, 243, 221)');
   await page.locator('#flat-grid [data-square=e2]').click();
   await page.locator('#flat-grid [data-square=e4]').click();
   await expect(page.locator('#turn-chip')).toHaveText('Black to move');
   await page.locator('#match-menu').click();
   await page.locator('#match-panel [data-preferences]').click();
   await page.locator('#preferences [name=view]').selectOption('3d');
   await page.locator('#preferences button').click();
   await page.locator('#close-panel').click();
   await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
   await expect(page.locator('#scene')).toHaveAttribute('data-board-theme','emerald-palace');
   await expect(page.locator('#count')).toHaveText('1');
   await page.screenshot({path:'test-results/emerald-board.png'});
   page.once('dialog',d=>d.accept());await page.locator('#back-lobby').click();
   await page.locator('#sign-out').click();
   await expect(page.locator('#board-equipped-name')).toHaveText('Royal Ivory');
  }finally{
   if(gameId)await pool.query('DELETE FROM games WHERE id=$1',[gameId]);
   await pool.query('DELETE FROM users WHERE id=$1',[opponent]);
  }
 }finally{await pool.query('DELETE FROM users WHERE id=$1',[user.id]);await pool.end();}
});
