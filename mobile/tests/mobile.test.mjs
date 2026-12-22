import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import vm from 'node:vm';
import {staging,validateDist,releaseIssues} from '../scripts/profile.mjs';
const read=file=>readFileSync(file,'utf8');

test('exact staging root, no insecure or ambiguous origins',()=>{
  assert.equal(staging('https://staging.example.org/'),'https://staging.example.org');
  for(const input of [undefined,'http://x.example','https://user@stage.example','https://stage.example:444',
    'https://stage.example/#invite','https://stage.example/?x','https://stage.example/path',
    'https://*.example','https://127.0.0.1','https://stage.localhost','https://example.org\\@evil.org'])
    assert.throws(()=>staging(input));
});

test('incomplete and external bundles are refused, releases always fail closed',()=>{
  const dir=mkdtempSync('test-artifacts-');
  try{
    const html=dir+'/index.html';
    writeFileSync(html,'<head></head>');
    assert.throws(()=>validateDist(dir),/Missing/);
    writeFileSync(html,'<script src="https://example.org/b.js"></script><link href="/assets/a.css">');
    assert.throws(()=>validateDist(dir),/Invalid/);
    mkdirSync(dir+'/assets');
    for(const name of ['b.js','a.css'])writeFileSync(dir+'/assets/'+name,'x');
    writeFileSync(html,read(html).replace('https://example.org','/assets'));
    assert.throws(()=>validateDist(dir),/board.glb/);
    writeFileSync(dir+'/native-profile.json','{"mode":"bundled"}');
    assert.equal(releaseIssues(dir).length,2);
    writeFileSync(dir+'/native-profile.json','{"mode":"remote"}');
    writeFileSync(dir+'/unknown.wasm','test');
    assert.equal(releaseIssues(dir).length,4);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('back dismisses an open modal, otherwise asks the OS to background without a move',()=>{
  const window=new EventTarget(),document=new EventTarget();
  let closed=false,dialog={requestClose(){closed=true;}};
  document.getElementById=()=>null;
  document.querySelector=()=>dialog;
  vm.runInNewContext(read('scripts/native-shell.js'),{window,document,Event,CustomEvent,navigator:{onLine:false}});
  const back=()=>window.dispatchEvent(new Event('arena:back',{cancelable:true}));
  assert.equal(back(),false);
  assert.ok(closed);
  dialog=null;
  assert.equal(back(),true);
  let online,active;
  window.addEventListener('arena:network',e=>online=e.detail.online);
  window.addEventListener('arena:visibility',e=>active=e.detail.active);
  document.hidden=true;
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('offline'));
  assert.equal(active,false);
  assert.equal(online,false);
});

test('native release and backup protections stay in source',()=>{
  assert.match(read('android/app/build.gradle'),/withBuildType\("release"\)[\s\S]*it.enable = false/);
  assert.match(read('ios/App/App/App.swift'),/#if !DEBUG\s+#error/);
  assert.match(read('android/app/src/main/AndroidManifest.xml'),/allowBackup="false"/);
  assert.match(read('ios/App/App/RefreshVault.swift'),/kSecAttrAccessibleWhenUnlockedThisDeviceOnly/);
  assert.doesNotMatch(read('capacitor.config.ts'),/allowNavigation|serverUrl|url:/);
});

test('bundled 3D import warms each model once and leaves 2D alone',()=>{
  const window=new EventTarget(),document=new EventTarget(),match={dataset:{rendererState:'ready'}};
  const links=[];
  let observe;
  document.getElementById=()=>match;
  document.createElement=()=>({});
  document.head={append:link=>links.push(link)};
  class MutationObserver {
    constructor(listener){this.listener=listener;}
    observe(target){assert.equal(target,match);observe=this.listener;}
    disconnect(){observe=null;}
  }
  vm.runInNewContext(read('scripts/native-shell.js'),{window,document,Event,CustomEvent,MutationObserver});
  observe();
  assert.equal(links.length,0);
  match.dataset.rendererState='loading';
  observe();
  assert.equal(observe,null);
  assert.equal(new Set(links.map(x=>x.href)).size,15);
  assert.equal(links.filter(x=>x.href.endsWith('.glb')).length,14);
  assert.ok(links.every(x=>x.href.startsWith('/models/royal/')&&x.as==='fetch'&&x.crossOrigin==='anonymous'));
});

test('patched plist works for CommonJS CLI consumers and native project files',async()=>{
  const {createRequire}=await import('node:module');
  const require=createRequire(import.meta.url);
  const plist=require('plist');
  const simpler=require('simple-plist');
  for(const file of ['ios/App/App/Info.plist','ios/App/App/PrivacyInfo.xcprivacy']){
    const contents=plist.parse(read(file));
    assert.deepEqual(plist.parse(plist.build(contents)),contents);
    assert.deepEqual(simpler.parse(simpler.stringify(contents)),contents);
  }
  const project=require('xcode').project('ios/App/App.xcodeproj/project.pbxproj');
  project.parseSync();
  assert.ok(project.hasFile('NativeSession.swift'));
  const data={test:'fixture'};
  assert.deepEqual(plist.parseBinary(plist.buildBinary(data)),data);
});
