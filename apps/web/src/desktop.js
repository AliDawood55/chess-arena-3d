import './desktop.css';

export function setupDesktop(){
  if(import.meta.env.MODE !== 'production' && import.meta.env.MODE !== 'desktop')return;
  const root=document.getElementById('dashboard');
  const grid=root.querySelector('.mode-grid');
  const strip=document.createElement('div');
  strip.className='desk-picker';
  const panels=[grid.querySelector('.mode-online'),grid.querySelector('.mode-ai')];
  const choices=panels.map((panel,i)=>{
    panel.id ||= 'desk-panel-'+i;
    const button=document.createElement('button');
    button.type='button';
    button.setAttribute('aria-controls',panel.id);
    button.addEventListener('click',()=>select(i));
    strip.append(button);
    return button;
  });
  function select(i){
    grid.dataset.panel=String(i);
    choices.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
  }
  function labels(){
    const ar=document.documentElement.dir==='rtl';
    choices[0].textContent=ar?'عبر الإنترنت':'Online';
    choices[1].textContent=ar?'على هذا الجهاز':'On this device';
  }
  labels();
  window.addEventListener('arena:language',labels);
  root.querySelector('.match-choices h2').after(strip);
  document.getElementById('hero-play').addEventListener('click',()=>select(0),true);
  select(0);
  const clock=document.getElementById('public-time-control');
  const presets=document.createElement('div');
  presets.className='desk-times';
  presets.dir='ltr';
  const buttons=Array.from(clock.options,option=>{
    const b=document.createElement('button');
    b.type='button';
    b.textContent=option.text;
    b.addEventListener('click',()=>{
      if(clock.disabled||option.disabled)return;
      clock.value=option.value;
      clock.dispatchEvent(new Event('change',{bubbles:true}));
    });
    presets.append(b);
    return b;
  });
  function sync(){
    buttons.forEach((b,i)=>{
      b.disabled=clock.disabled||clock.options[i].disabled;
      b.setAttribute('aria-pressed',String(i===clock.selectedIndex));
    });
  }
  presets.setAttribute("role","group");
  clock.closest("label").after(presets);
  function timeLabel(){presets.setAttribute("aria-label",document.documentElement.dir==="rtl"?"وقت المباراة":"Time control");}
  timeLabel();window.addEventListener("arena:language",timeLabel);
  clock.addEventListener('change',sync);
  new MutationObserver(sync).observe(clock,{attributes:true,subtree:true,attributeFilter:['disabled']});
  sync();
  document.body.classList.add('desk-ready');
}
