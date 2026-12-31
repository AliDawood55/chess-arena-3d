import {setupLanguage,setLanguage,t} from './i18n.js';
// Only device preferences are stored. Authentication stays in HttpOnly cookies.
const defaults={presentation:'immersive',language:'en',view:'3d',speed:'normal',quality:'auto',volume:32,mute:false,hints:true,coordinates:true,localCamera:true};
const key='arena.preferences.v1';
export const preferences={...defaults};
export function setupPreferences(changed){
  const dialog=document.querySelector('#preferences');
  let stored;
  try{stored=JSON.parse(localStorage.getItem(key));}catch{/* Storage may be disabled. */}
  for(const field of dialog.querySelectorAll('[name]')){
    const name=field.name,value=stored?.[name];
    if(typeof value===typeof defaults[name]){
      if(field.type==='checkbox')field.checked=value;
      else if(field.type==='range'||[...field.options].some(o=>o.value===value))field.value=value;
    }
    function read(){
      preferences[name]=field.type==='checkbox'?field.checked:field.type==='range'?field.valueAsNumber:field.value;
    }
    read();
    field.addEventListener('input',()=>{
      read();
      if(name==='language')setLanguage(preferences.language);
      try{localStorage.setItem(key,JSON.stringify(preferences));}catch{
        document.querySelector('#storage-note').textContent=t('Changes apply to this tab only.');
      }
      changed(name);
    });
  }
  setupLanguage(preferences.language);
  // The dashboard shortcuts use the same inputs, persistence and events as the dialog.
  const languageButton=document.getElementById('language-switch');
  const languageField=dialog.querySelector('[name=language]');
  const viewField=dialog.querySelector('[name=view]');
  const layoutField=dialog.querySelector('[name=presentation]');
  const showHistory=document.getElementById('show-history');
  const views=document.querySelectorAll('[data-view-choice]');
  function syncShortcuts(){
    showHistory.checked=layoutField.value==='competitive';
    const next=languageField.value==='ar'?'en':'ar';
    languageButton.lang=next;
    languageButton.dir=next==='ar'?'rtl':'ltr';
    languageButton.textContent=next==='ar'?'العربية':'English';
    for(const button of views)button.setAttribute('aria-pressed',String(viewField.value===button.dataset.viewChoice));
  }
  function choose(field,value){
    if(field.value===value)return;
    field.value=value;
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  languageButton.addEventListener('click',()=>choose(languageField,languageButton.lang));
  for(const button of views)button.addEventListener('click',()=>choose(viewField,button.dataset.viewChoice));
  showHistory.addEventListener('change',()=>choose(layoutField,showHistory.checked?'competitive':'immersive'));
  layoutField.addEventListener('input',syncShortcuts);
  viewField.addEventListener('input',syncShortcuts);
  languageField.addEventListener('input',syncShortcuts);
  syncShortcuts();
  for(const button of document.querySelectorAll('[data-preferences]')){
    button.addEventListener('click',()=>dialog.showModal());
  }
}
