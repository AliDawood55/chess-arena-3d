import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {Chess} from 'chess.js';
test('monthly championship flows from registration to ready and live match, responsive and bilingual',async({page})=>{
 const me={id:randomUUID(),username:'RoyalCupPlayer',email:'royalcup@example.test',emailVerified:true,avatar:null,createdAt:new Date().toISOString()};
 const month='2027-01',fixtureId='G1-R1-B1',gameId=randomUUID(),opponentId=randomUUID();
 const fen=new Chess().fen(),now=new Date(),scheduledAt=new Date(Date.now()+60000).toISOString();
 const ownPath='/api/v1/me/competitions/monthly/'+month;
 let phase='registration',entry=null,myReady=false,live=false,finished=false;
 const mutations=[];
 function own(){return {month,season:'2027-Q1',rulesVersion:'royal-monthly-v1',phase,capacity:100,registrationLimit:200,registered:entry?100:99,checkedIn:entry?.checkedIn?100:99,selected:phase==='scheduled'?100:0,
  registrationClosesAt:'2027-01-08T00:00:00Z',firstRoundAt:'2027-01-11T17:00:00Z',eligible:true,rank:'silver',entry,
  fixtures:phase==='scheduled'?[{id:fixtureId,round:1,board:1,scheduledAt,timeControl:'15+10',color:'white',myReady,opponentReady:myReady,opponent:'<b>Royal Opponent</b>',readyAllowed:!live,gameId:live?gameId:null,gameState:live?(finished?'finished':'active'):null,gameResult:finished?'1-0':null,reviewedResult:null}]:[]};}
 await page.route('**/api/v1/me',r=>r.fulfill({json:me}));
 await page.route('**/api/v1/competitions/monthly',r=>r.fulfill({json:{month}}));
 await page.route('**'+ownPath,async r=>{
  if(r.request().method()==='POST'){
   const data=r.request().postDataJSON();mutations.push(data);
   expect(data.rulesVersion).toBe('royal-monthly-v1');
   if(data.action==='register')entry={registered:true,checkedIn:false,selected:false,group:null};
   if(data.action==='check-in')entry={...entry,checkedIn:true};
  }
  await r.fulfill({json:own()});
 });
 await page.route('**'+ownPath+'/ready',r=>{
  expect(r.request().postDataJSON()).toEqual({fixtureId});myReady=true;return r.fulfill({json:own()});
 });
 await page.route('**/api/v1/competitions/monthly/'+month+'/standings',r=>r.fulfill({json:{settled:0,total:450,complete:false,qualification:{status:'pending'},groups:Array.from({length:10},(_,i)=>({id:i+1,players:Array.from({length:10},(_,j)=>({name:j===0?'<script>safe text</script>':'Player '+(j+1),rank:1,played:0,points:0,sonnebornBerger:0}))}))}}));
 await page.route('**/api/v1/games/open',r=>r.fulfill({json:[]}));
 await page.route('**/api/v1/games/'+gameId,r=>r.fulfill({json:{id:gameId,state:finished?'finished':'active',version:finished?1:0,myColor:'w',white:me.username,black:'Royal Opponent',fen,result:finished?'1-0':null,reason:finished?'resign':null,createdAt:now.toISOString(),endedAt:finished?now.toISOString():null,rated:false,competition:'tournament',timeControl:'15+10',clockMode:'automatic',awaitingClockPress:false,clock:{whiteMs:900000,blackMs:900000,running:finished?null:'w',initialMs:900000,incrementMs:10000},initialFen:fen,moves:[],opponentPresent:true}}));
 await page.route('**/api/v1/games/'+gameId+'/players',r=>r.fulfill({json:{white:{id:me.id,username:me.username,avatar:null},black:{id:opponentId,username:'Royal Opponent',avatar:null}}}));
 await page.route('**/api/v1/games/'+gameId+'/events',r=>r.fulfill({status:503,body:'Unavailable in fixture'}));
 await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',presentation:'competitive'})));
 await page.setViewportSize({width:390,height:844});
 await page.goto('/');
 const trigger=page.locator('#monthly-open'),dialog=page.locator('#monthly-dialog'),primary=page.locator('#monthly-primary');
 await expect(trigger).toBeVisible();await trigger.click();
 await expect(dialog).toBeVisible();await expect(primary).toHaveText('Register for championship');await expect(primary).toBeDisabled();
 await page.locator('#monthly-consent').check();await expect(primary).toBeEnabled();await primary.click();
 await expect(page.locator('#monthly-status')).toContainText('Registration received');
 await expect(page.locator('#monthly-registered')).toHaveText('100');
 await dialog.press('Escape');phase='check-in';await trigger.click();
 await expect(primary).toHaveText('Confirm attendance');await primary.click();await expect(page.locator('#monthly-status')).toContainText('Attendance confirmed');
 await dialog.press('Escape');phase='scheduled';entry={...entry,selected:true,group:1};
 await page.locator('#language-switch').click();await trigger.click();
 await expect(page.locator('#monthly-title')).toHaveText('البطولة الشهرية');
 await expect(page.locator('#monthly-opponent')).toHaveText('<b>Royal Opponent</b>');
 await expect(page.locator('#monthly-opponent b')).toHaveCount(0);
 await expect(page.locator('#monthly-table-body tr')).toHaveCount(10);
 await expect(page.locator('#monthly-table-body script')).toHaveCount(0);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await expect(primary).toHaveText('جاهز للعب');await primary.click();
 await expect(page.locator('#monthly-fixture-status')).toContainText('اللاعبان جاهزان');
 live=true;
 await expect(primary).toHaveText('ادخل المباراة',{timeout:15000});
 await primary.click();
 await expect(dialog).not.toBeVisible();await expect(page.locator('#match-screen')).toBeVisible();
 await expect(page.locator('#match-title')).toHaveText('مباراة بطولة');
 await expect(page.locator('#create-match')).toBeHidden();
 finished=true;
 await expect(page.locator('#result-dialog')).toBeVisible({timeout:20000});
 await expect(page.locator('#result-reason')).toContainText('نتيجة البطولة قيد المراجعة');
 await expect(page.locator('#again')).toHaveText('العودة للبطولة');
 await page.locator('#again').click();await expect(dialog).toBeVisible();
 expect(mutations.map(x=>x.action)).toEqual(['register','check-in']);
});
test('disabled tournament feature does not add a dead navigation item',async({page})=>{
 await page.route('**/api/v1/competitions/monthly',r=>r.fulfill({status:404,json:{message:'Monthly competition unavailable'}}));
 await page.goto('/');
 await expect(page.locator('#monthly-open')).toBeHidden();
});

test('knockout bracket, reigning champion, season and appeal are responsive and preserve literal player names',async({page})=>{
 const month='2027-03',path='/api/v1/competitions/monthly/'+month,ownPath='/api/v1/me/competitions/monthly/'+month;
 const me={id:randomUUID(),username:'CupPlayer',email:'cup@example.test',emailVerified:true,avatar:null,createdAt:new Date().toISOString()};
 let appealed=false;
 const own=()=>({month,season:'2027-Q1',rulesVersion:'royal-monthly-v1',phase:'scheduled',capacity:100,registered:100,checkedIn:100,selected:100,registrationClosesAt:'2027-03-08T00:00:00Z',firstRoundAt:'2027-03-11T17:00:00Z',rank:'gold',eligible:true,entry:{registered:true,checkedIn:true,selected:true,group:1},
 champion:{month:'2027-02',name:'<b>Previous champion</b>'},history:[{month:'2027-02',name:'<b>Previous champion</b>'}],leaderboard:[{rank:1,name:'Previous champion',points:100},{rank:2,name:'CupPlayer',points:70}],
 fixtures:[{id:'K1-1-G1',round:10,seriesIndex:0,reviewedResult:'1-0',appealAllowed:!appealed,appealStatus:appealed?'pending':null,gameState:'finished',timeControl:'15+10',scheduledAt:'2027-03-22T17:00:00Z',color:'white',opponent:'Opponent'}]});
 await page.route('**/api/v1/me',r=>r.fulfill({json:me}));
 await page.route('**/api/v1/competitions/monthly',r=>r.fulfill({json:{month}}));
 await page.route('**'+ownPath,r=>r.fulfill({json:own()}));
 await page.route('**'+path+'/standings',r=>r.fulfill({json:{settled:450,total:450,complete:true,groups:[{id:1,players:[{name:'CupPlayer',rank:1,played:9,points:9,sonnebornBerger:30}]}],qualification:{status:'qualified',players:[]},
 bracket:{status:'knockout',champion:null,rounds:[{id:'K1-1',round:1,slot:1,first:'Same name',second:'Same name',firstScore:2,secondScore:0,winner:'Same name',winnerSeat:'first'},{id:'K2-1',round:2,slot:1,first:'Same name',second:'<script>literal</script>',firstScore:0,secondScore:0,winner:null,winnerSeat:null}]}}}));
 await page.route('**'+ownPath+'/appeal',r=>{expect(r.request().postDataJSON()).toEqual({fixtureId:'K1-1-G1',reason:'Please review the recorded result'});appealed=true;return r.fulfill({json:own()});});
 await page.setViewportSize({width:390,height:844});await page.goto('/');
 await page.locator('#monthly-open').click();
 const dialog=page.locator('#monthly-dialog');
 await expect(page.locator('#monthly-champion-name')).toHaveText('<b>Previous champion</b>');await expect(page.locator('#monthly-champion-name b')).toHaveCount(0);
 await expect(page.locator('#monthly-bracket')).toBeVisible();await expect(page.locator('.monthly-winner')).toHaveCount(1);
 await expect(page.locator('#monthly-bracket-rounds script')).toHaveCount(0);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await page.locator('#monthly-season > summary').click();await expect(page.locator('#monthly-season-list')).toContainText('100');
 await page.locator('#monthly-history > summary').click();await expect(page.locator('#monthly-history-list')).toContainText('Previous champion');
 await page.locator('#monthly-appeal > summary').click();await page.locator('#monthly-appeal-reason').fill('Please review the recorded result');await page.locator('#monthly-appeal-submit').click();
 await expect(page.locator('#monthly-status')).toContainText('Appeal pending review');
 await expect(page.locator('#monthly-appeal')).toBeHidden();
 await dialog.press('Escape');await page.locator('#language-switch').click();await page.locator('#monthly-open').click();
 await expect(page.locator('#monthly-bracket h3')).toHaveText('جدول الأدوار الإقصائية');
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});
