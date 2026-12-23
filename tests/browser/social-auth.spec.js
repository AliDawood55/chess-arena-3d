import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

test('unconfigured providers are explicit, disabled and translated',async({page})=>{
 await page.route('**/api/v1/auth/social/providers',route=>route.fulfill({json:{google:false,facebook:false}}));
 await page.goto('/');
 await page.locator('#sign-in').click();
 await expect(page.locator('#social-auth')).toBeVisible();
 await expect(page.locator('#social-login-google')).toBeDisabled();
 await expect(page.locator('#social-login-facebook')).toBeDisabled();
 await expect(page.locator('#social-auth-status')).toHaveText('Social sign-in is not configured.');
 await page.locator('#auth-close').click();
 await page.locator('#language-switch').click();
 await page.locator('#sign-in').click();
 await expect(page.locator('#social-login-google')).toContainText('المتابعة باستخدام Google');
 await expect(page.locator('#social-auth-status')).toContainText('لم يتم تهيئة');
 await expect(page.locator('#account-form')).toBeVisible();
});

test('configured Google uses the server authorization URL only; foreign endpoint is rejected',async({page})=>{
 await page.route('**/api/v1/auth/social/providers',route=>route.fulfill({json:{google:true,facebook:true}}));
 let unsafe=true,starts=0;
 await page.route('**/api/v1/auth/social/google/start',async route=>{
  starts++;expect(route.request().postDataJSON()).toEqual({mode:'login'});
  await route.fulfill({json:{url:unsafe?'https://invalid.example/unsafe':'https://accounts.google.com/o/oauth2/v2/auth?state=test'}});
 });
 await page.route('https://accounts.google.com/o/oauth2/v2/auth?*',route=>route.fulfill({contentType:'text/plain',body:'Provider navigation fixture; no real account sign-in'}));
 await page.goto('/');
 await page.locator('#sign-in').click();
 await expect(page.locator('#social-login-google')).toBeEnabled();
 await page.locator('#social-login-google').click();
 await expect(page.locator('#auth-error')).toContainText('Social sign-in could not be completed.');
 expect(new URL(page.url()).hostname).toBe('127.0.0.1');
 unsafe=false;
 await page.locator('#social-login-google').click();
 await expect(page).toHaveURL(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/);
 expect(starts).toBe(2);
});

test('profile displays only returned Facebook friends and hides them on request',async({page})=>{
 await page.route('**/api/v1/auth/social/providers',route=>route.fulfill({json:{google:true,facebook:true}}));
 const id=randomUUID(),user={id,username:'FixturePlayer',email:'fixture@gmail.com',emailVerified:true,avatar:null,createdAt:new Date().toISOString()};
 let hidden=false,hideRequests=0;
 await page.route('**/api/v1/me',route=>route.fulfill({json:user}));
 await page.route('**/api/v1/me/social',route=>route.fulfill({json:{
  hasPassword:false,emailConnected:true,identities:[{provider:'google',displayName:'Fixture Player'},{provider:'facebook',displayName:'Fixture Player'}],
  friendsStatus:hidden?'hidden':'ready',friends:hidden?[]:[{id:randomUUID(),username:'FriendPlayer',displayName:'<script>not markup</script>',avatar:null}]
 }}));
 await page.route('**/api/v1/me/social/hide-friends',route=>{hidden=true;hideRequests++;return route.fulfill({status:204});});
 await page.goto('/');
 await expect(page.locator('#profile')).toBeVisible();
 await page.locator('#profile').click();
 await expect(page.locator('#social-identities')).toContainText('Facebook');
 await expect(page.locator('#social-friends li')).toHaveCount(1);
 await expect(page.locator('#social-friends li strong')).toHaveText('FriendPlayer');
 await expect(page.locator('#social-friends li small')).toHaveText('<script>not markup</script>');
 await expect(page.locator('#social-friends script')).toHaveCount(0);
 await expect(page.locator('#social-link-facebook')).toHaveText('Refresh Facebook friends');
 await expect(page.locator('#account-change-password')).toBeHidden();
 await page.locator('#social-hide-friends').click();
 await expect(page.locator('#social-friends li')).toHaveCount(0);
 await expect(page.locator('#social-friends-status')).toHaveText('Facebook friends are hidden.');
 expect(hideRequests).toBe(1);
});
