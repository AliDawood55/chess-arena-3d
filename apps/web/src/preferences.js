import {setupLanguage,setLanguage,t} from './i18n.js';
// Only device preferences are stored. Authentication stays in HttpOnly cookies.
const defaults={presentation:'immersive',language:'en',view:'3d',speed:'normal',quality:'auto',volume:32,mute:false,hints:true,coordinates:true};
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
  for(const button of document.querySelectorAll('[data-preferences]')){
    button.addEventListener('click',()=>dialog.showModal());
  }
}
