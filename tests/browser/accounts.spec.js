import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

test('guest can register, reload, inspect profile, logout and sign back in',async({page})=>{
  const suffix=randomUUID().slice(0,8);
  const username='Arena_'+suffix,email='browser_'+suffix+'@example.test',password='test-only-browser-password-123';
  await page.goto('/');
  await expect(page.locator('#account-name')).toHaveText('Guest player');
  await page.locator('#sign-up').click();
  await expect(page.getByLabel('Email',{exact:true})).toHaveCount(1);
  await expect(page.locator('#account-dialog')).toBeVisible();
  await page.locator('#account-dialog').getByLabel('Username',{exact:true}).fill(username);
  await page.locator('#account-dialog').getByLabel('Email',{exact:true}).fill(email);
  await page.locator('#account-dialog').getByLabel('Password',{exact:true}).fill(password);
  await page.locator('#auth-submit').click();
  await expect(page.locator('#account-name')).toHaveText(username);
  await page.reload();await expect(page.locator('#account-name')).toHaveText(username);
  await page.getByRole('button',{name:'My profile'}).click();
  await expect(page.locator('#profile-email')).toHaveText(email);
  await page.getByRole('button',{name:'Close profile'}).click();
  await page.getByRole('button',{name:'Sign out'}).click();await expect(page.locator('#account-name')).toHaveText('Guest player');
  await page.locator('#sign-in').click();await page.locator('#account-dialog').getByLabel('Email',{exact:true}).fill(email);
  await page.locator('#account-dialog').getByLabel('Password',{exact:true}).fill('incorrect-password-123');await page.locator('#auth-submit').click();
  await expect(page.locator('#auth-error')).toContainText('Invalid email or password');
  await page.locator('#account-dialog').getByLabel('Password',{exact:true}).fill(password);await page.locator('#auth-submit').click();
  await expect(page.locator('#account-name')).toHaveText(username);
});
