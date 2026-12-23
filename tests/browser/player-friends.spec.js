import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
test('unified friends and opponent profiles work for two real web accounts',async({browser,baseURL})=>{
 test.setTimeout(90000);
 const a=await browser.newContext({viewport:{width:1280,height:900}}),b=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 try{
  async function register(context){const username='Buddy_'+randomUUID().slice(0,8);const r=await context.request.post(baseURL+'/api/v1/auth/register',{headers:{Origin:baseURL},data:{username,email:username+'@example.test',password:'fixture-friends-browser-123'}});expect(r.status()).toBe(201);return r.json();}
  const ua=await register(a),ub=await register(b);
  const r=await a.request.post(baseURL+'/api/v1/games',{headers:{Origin:baseURL},data:{timeControl:'untimed'}});expect(r.status()).toBe(201);
  const {game,invitation}=await r.json();
  const joined=await b.request.post(baseURL+'/api/v1/invitations/redeem',{headers:{Origin:baseURL},data:{token:invitation.token}});expect(joined.status()).toBe(200);
  const pa=await a.newPage(),pb=await b.newPage();
  await pa.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',presentation:'competitive'})));
  await pb.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',presentation:'competitive'})));
  await pa.goto(baseURL+'/#game='+game.id);await pb.goto(baseURL+'/');
  await expect(pa.locator('#match-screen')).toBeVisible();
  const link=pa.locator('#opponent-profile-link');await expect(link).toBeEnabled();
  await link.click();await expect(pa.locator('#other-player-name')).toHaveText(ub.username);
  await pa.locator('#other-player-actions').getByRole('button',{name:'Add friend'}).click();
  await expect(pa.locator('#other-player-relation')).toHaveText('Request sent');
  await pb.locator('#friends-open').click();await expect(pb.locator('#friends-list')).toContainText(ua.username);
  await pb.locator('#friends-list').getByRole('button',{name:'Accept',exact:true}).click();
  await expect(pb.locator('#friends-list')).toContainText('Friends');
  const result=await a.request.get(baseURL+'/api/v1/me/friends');expect((await result.json()).players[0].relation).toBe('friend');
  expect(await pb.locator('#friends-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 }finally{await a.close();await b.close();}
});
