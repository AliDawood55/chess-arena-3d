import {arabic} from './arabic.js';
import {journeyArabic} from './experience-journey-arabic.js';
const translations={...arabic,...journeyArabic};

export let language='en';

// English source phrases double as keys. Only trusted templates are formatted.
export function t(key,...values){
  const phrase=language==='ar'&&Object.hasOwn(translations,key)?translations[key]:key;
  return values.length?phrase.replace(/\{(\d+)\}/g,(_,i)=>values[i]):phrase;
}

export function isolate(value){
  return language==='ar'?'\u2068'+value+'\u2069':String(value);
}

export function pieceLabel(color,name){
  if(!name)return t('empty');
  return language==='ar'?t(name)+' '+t(color==='w'?'white':'black'):(color==='w'?'White ':'Black ')+name;
}

// Bind the original HTML once, before player data or generated controls exist.
// Replaced text nodes belong to their own renderers and are never translated here.
const bindings=[];
export function setupLanguage(initial){
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
    const node=walker.currentNode,original=node.data,key=original.trim();
    if(Object.hasOwn(translations,key))bindings.push(()=>{
      if(node.isConnected)node.data=original.replace(key,()=>t(key));
    });
  }
  for(const attr of ['aria-label','title']){
    for(const node of document.querySelectorAll('['+attr+']')){
      const key=node.getAttribute(attr);
      if(Object.hasOwn(translations,key))bindings.push(()=>node.setAttribute(attr,t(key)));
    }
  }
  setLanguage(initial);
}

export function setLanguage(next){
  language=next==='ar'?'ar':'en';
  document.documentElement.lang=language;
  document.documentElement.dir=language==='ar'?'rtl':'ltr';
  document.title=t('Chess Arena 3D — Royal Edition');
  for(const update of bindings)update();
  window.dispatchEvent(new Event('arena:language'));
}

// Server and transport errors are untrusted. Only show recognized messages.
export function errorKey(error,fallback='Request failed.'){
  return Object.hasOwn(translations,error?.message)?error.message:fallback;
}
