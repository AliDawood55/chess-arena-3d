// Only bundled pages receive these notifications. No game or account mutations.
(() => {
  // Start the local model reads alongside the lazy board module. Match the
  // renderer fetch mode. Do nothing on the dashboard or in 2D-only games.
  const match=document.getElementById('match-screen');
  if(match){
    const preload=new MutationObserver(()=>{
      if(match.dataset.rendererState!=='loading')return;
      preload.disconnect();
      const names=['board','hall',...['w','b'].flatMap(side=>Array.from('kqrbnp',p=>side+p))];
      for(const name of ['manifest.json',...names.map(n=>n+'.glb')]){
        const link=document.createElement('link');
        link.rel='preload';
        link.as='fetch';
        link.crossOrigin='anonymous';
        link.href='/models/royal/'+name;
        document.head.append(link);
      }
    });
    preload.observe(match,{attributes:true,attributeFilter:['data-renderer-state']});
  }
  const notify=(type,detail)=>window.dispatchEvent(new CustomEvent('arena:'+type,{detail}));
  document.addEventListener('visibilitychange',()=>notify('visibility',{active:!document.hidden}));
  for(const name of ['online','offline']) window.addEventListener(name,()=>notify('network',{online:navigator.onLine}));
  window.addEventListener('arena:back',event=>{
    const dialog=document.activeElement?.closest?.('dialog[open]:modal') ?? document.querySelector('dialog[open]:modal');
    if(dialog){
      event.preventDefault();
      if(typeof dialog.requestClose==='function')dialog.requestClose();
      else if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
    }
  });
})();
