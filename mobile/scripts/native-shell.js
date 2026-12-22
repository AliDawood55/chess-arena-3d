// Only bundled pages receive these notifications. No game or account mutations.
(() => {
  const notify=(type,detail)=>window.dispatchEvent(new CustomEvent('arena:'+type,{detail}));
  document.addEventListener('visibilitychange',()=>notify('visibility',{active:!document.hidden}));
  for(const name of ['online','offline']) window.addEventListener(name,()=>notify('network',{online:navigator.onLine}));
  window.addEventListener('arena:back',event=>{
    const dialog=document.querySelector('dialog[open]:modal');
    if(dialog){
      event.preventDefault();
      if(typeof dialog.requestClose==='function')dialog.requestClose();
      else if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
    }
  });
})();
