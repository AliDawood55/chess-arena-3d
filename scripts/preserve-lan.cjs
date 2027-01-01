// Run with Windows Node from the existing worktree. Only a temporary index is used.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'arena-preserve-'));
const env={...process.env,GIT_INDEX_FILE:path.join(dir,'index')};
function git(...args){
 return execFileSync('git',args,{env,encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim();
}
const branch='feature/mobile-auth-snapshot';
const paths=[
  ".gitignore",
  "apps/api/scripts/backup-distributed.mjs",
  "assets/blender/generate_royal_arena.py",
  "mobile/android/app/build.gradle",
  "mobile/android/app/capacitor.build.gradle",
  "mobile/android/capacitor.settings.gradle",
  "mobile/HYBRID.md",
  "mobile/android/app/src/debug/AndroidManifest.xml",
  "mobile/android/app/src/debug/java/com/royalarena/chess/HybridAssetPolicy.java",
  "mobile/android/app/src/debug/java/com/royalarena/chess/NativeSocialPolicy.java",
  "mobile/android/app/src/debug/java/com/royalarena/chess/UsbNativeSocial.java",
  "mobile/android/app/src/debug/java/com/royalarena/chess/UsbPreviewActivity.java",
  "mobile/android/app/src/test/java/com/royalarena/chess/HybridAssetPolicyTest.java",
  "mobile/android/app/src/test/java/com/royalarena/chess/NativeSocialPolicyTest.java",
  "mobile/scripts/sync-hybrid-android.mjs"
];
try{
 if(!/[:/]AliDawood55\/chess-arena-3d(?:\.git)?$/i.test(git('remote','get-url','--push','origin')))throw Error('Check repository');
 if(git('rev-parse','HEAD')!=='9a7aa1ad425a2e3fe64a9bf9909518197b3719b5')throw Error('Unexpected local base');
 const parent=git('rev-parse','refs/remotes/origin/'+branch);
 if(git('rev-parse',parent+'^')!=='8a60b4449d2733f7fe6172ecb2931e41987af25d')throw Error('Unexpected remote state. Check if already saved.');
 git('read-tree',parent);
 for(const folder of ['deploy/lan-native-auth','mobile/android/app/src/debug/res']){
   for(const rel of fs.readdirSync(folder,{recursive:true})){
     const file=folder+'/'+rel.replaceAll('\\','/');
     if(!fs.lstatSync(file).isFile())continue;
     if(folder.startsWith('deploy/')?!/\/(Dockerfile\.api|package(-lock)?\.json|deploy\.sh|README\.md|compose\.ya?ml)$/.test(file):!/\.(xml|crt|pem)$/.test(file))
       throw Error('Review unexpected file: '+file);
     paths.push(file);
   }
 }
 for(const file of paths){
   if(!fs.lstatSync(file).isFile()||fs.statSync(file).size>2000000)throw Error('Review '+file);
   const data=fs.readFileSync(file,'utf8');
   if(data.includes('\0')||/PRIVATE KEY-----|GOCSPX-|gh[pousr]_|github_pat_|AIza[A-Za-z0-9_-]{30}|AKIA[A-Z0-9]{16}|postgres(?:ql)?:\/\/[^/\s]+:[^$\s/]+@|(?:CLIENT_SECRET|DB_PASSWORD|storePassword|keyPassword)\s*[:=]\s*['"]?[A-Za-z0-9_-]{8,}/i.test(data))throw Error('Review possible secret in '+file);
   if(/\.(pem|crt)$/.test(file)&&!/^-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*$/.test(data))throw Error('Expected public certificate only: '+file);
 }
 git('add','--',...paths);
 const tree=git('write-tree');
 const delta=git('diff','--name-only',parent,tree);
 if(!delta||delta.split('\n').some(x=>!paths.includes(x)))throw Error('Unexpected or empty changes');
 console.log(delta);
 const sha=git('commit-tree',tree,'-p',parent,'-m','Preserve Android LAN bridge, Gradle, native tests, deployment scripts and Blender generator');
 git('push','origin',sha+':refs/heads/'+branch);
 console.log('Saved to PR #107:',sha);
}finally{fs.rmSync(dir,{recursive:true,force:true});}
