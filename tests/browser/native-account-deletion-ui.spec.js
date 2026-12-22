import {test,expect} from '@playwright/test';

// UI-only regression: use the real shared account-security module with an
// injected request fixture. The PostgreSQL/native contract suite separately
// verifies actual account deletion. No real account is deleted here.
async function fixture(page,nativeMode){
 await page.route('**/__arena-native-delete-ui',route=>route.fulfill({contentType:'text/html',body:
  '<!doctype html><html><body><button id="auth-switch">Account</button><button id="logout-all">Log out</button><input id="email"><dialog id="account-dialog"></dialog></body></html>'
 }));
 await page.goto('/__arena-native-delete-ui');
 await page.evaluate(async nativeMode=>{
  const {createAccountSecurity}=await import('/src/experience-journey-account.js');
  const state={user:{id:'test-account'},calls:[],complete:null,changed:0};
  const controller=createAccountSecurity({
   nativeMode,getUser:()=>state.user,isAccountBusy:()=>false,
   onChanged(profile){state.user=profile;state.changed++;controller.describe({});},
   onReset(){},onReturnToLogin(){},
   request(path,method,body){
    state.calls.push({path,method,body});
    return new Promise((resolve,reject)=>{state.complete=outcome=>{
     state.complete=null;
     if(outcome==='success')resolve(null);
     else if(outcome==='invalid-success')resolve({ok:true});
     else reject(Object.assign(new Error('test response'),typeof outcome==='number'?{status:outcome}:{}));
    };});
   }
  });
  state.setUser=user=>{state.user=user;controller.describe({});};
  window.fixture=state;
 },nativeMode);
}
async function submit(page){
 await page.locator('#account-delete-password').fill('fixture-only-password-123');
 await page.locator('#account-delete-proof').fill('DELETE');
 await page.locator('#account-delete-submit').click();
 await expect.poll(()=>page.evaluate(()=>typeof window.fixture.complete)).toBe('function');
}
test('native deletion requires explicit confirmation, clears sensitive inputs and handles the exact success',async({page})=>{
 await fixture(page,false);
 await expect(page.locator('#account-delete')).toHaveCount(0);
 await page.unroute('**/__arena-native-delete-ui');
 await fixture(page,true);
 await page.locator('#account-delete').click();
 await expect(page.locator('#account-delete-dialog')).toBeVisible();
 await page.locator('#account-delete-password').fill('fixture-only-password-123');
 await page.locator('#account-delete-proof').fill('delete');
 await page.locator('#account-delete-submit').click();
 expect(await page.evaluate(()=>window.fixture.calls.length)).toBe(0);
 await submit(page);
 await expect(page.locator('#account-delete-submit')).toBeDisabled();
 await expect(page.locator('#account-delete-close')).toBeDisabled();
 await expect(page.locator('#account-delete-password')).toHaveValue('');
 await page.keyboard.press('Escape');
 await expect(page.locator('#account-delete-dialog')).toBeVisible();
 await page.evaluate(()=>window.fixture.complete(401));
 await expect(page.locator('#account-delete-dialog-status')).toContainText('Current password is incorrect');
 await expect(page.locator('#account-delete-submit')).toBeEnabled();
 await expect(page.locator('#account-delete-proof')).toHaveValue('');
 expect(await page.evaluate(()=>window.fixture.changed)).toBe(0);
 await submit(page);
 expect(await page.evaluate(()=>window.fixture.calls.at(-1))).toEqual({path:'/auth/delete-account',method:'POST',body:{currentPassword:'fixture-only-password-123',confirm:'DELETE'}});
 await page.evaluate(()=>window.fixture.complete('success'));
 await expect(page.locator('#account-delete-dialog-status')).toContainText('Your account has been deleted');
 await expect(page.locator('#account-delete-form')).toBeHidden();
 expect(await page.evaluate(()=>({user:window.fixture.user,changed:window.fixture.changed,calls:window.fixture.calls.length}))).toEqual({user:null,changed:1,calls:2});
 await page.locator('#account-delete-close').click();
 await expect(page.locator('#account-delete')).toBeDisabled();
});
for(const outcome of ['unknown','invalid-success',503]){
 test('native deletion never invents success or automatically retries after '+outcome,async({page})=>{
  await fixture(page,true);
  await page.locator('#account-delete').click();
  await submit(page);
  await page.evaluate(outcome=>window.fixture.complete(outcome),outcome);
  await expect(page.locator('#account-delete-dialog-status')).toContainText('Account deletion could not be confirmed');
  await expect(page.locator('#account-delete-form')).toBeHidden();
  await page.locator('#account-delete-close').click();
  await expect(page.locator('#account-delete')).toBeDisabled();
  expect(await page.evaluate(()=>({changed:window.fixture.changed,calls:window.fixture.calls.length}))).toEqual({changed:0,calls:1});
  await page.evaluate(()=>{window.fixture.setUser(null);window.fixture.setUser({id:'test-account'});});
  await expect(page.locator('#account-delete')).toBeEnabled();
 });
}
