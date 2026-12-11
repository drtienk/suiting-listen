export const WORKER_VERSION='offline-1';
const APP_CACHE='suiting-app-offline-v1';
const AUDIO_CACHE='suiting-encrypted-v1';
const moduleBase=new URL('./',import.meta.url);
function libraryBase(base){return base.pathname.includes('/books/')?new URL('../../',base):base;}
function canonical(value){const u=new URL(value);u.hash='';u.search='';if(u.pathname.endsWith('/'))u.pathname+='index.html';return u.href;}

export async function ensureWorker(base=moduleBase){
 const expected=new URL('./sw.js?v='+WORKER_VERSION,base).href;
 let registration;
 try{registration=await navigator.serviceWorker.register(expected,{scope:base.href,updateViaCache:'none'});}
 catch(error){registration=await navigator.serviceWorker.getRegistration(base.href);if(!registration||registration.scope!==base.href)throw error;}
 if(registration.active?.scriptURL===expected&&registration.active.state==='activated')return registration;
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{cleanup();reject(Error('worker'));},20000);
  const workers=new Set();
  function cleanup(){clearTimeout(timer);registration.removeEventListener('updatefound',check);for(const w of workers)w.removeEventListener('statechange',check);}
  function check(){
   if(registration.active?.scriptURL===expected&&registration.active.state==='activated'){cleanup();resolve();return;}
   for(const w of [registration.installing,registration.waiting,registration.active])if(w&&!workers.has(w)){workers.add(w);w.addEventListener('statechange',check);}
  }
  registration.addEventListener('updatefound',check);check();
 });
 return registration;
}
export async function prepareLibrary(){
 if(!('serviceWorker' in navigator))return;
 try{await ensureWorker(libraryBase(moduleBase));}catch{}
}
export function setupUpdate({library=false}={}){
 const button=document.getElementById('app-update'),status=document.getElementById('app-update-status');
 if(!button||!status)return;
 let busy=false;
 function message(text){status.hidden=false;status.textContent=text;}
 async function waitForActivation(worker){
  if(!worker||worker.state==='activated')return;
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{cleanup();reject(Error('worker timeout'));},30000);
   function cleanup(){clearTimeout(timer);worker.removeEventListener('statechange',check);}
   function check(){if(worker.state==='activated'){cleanup();resolve();}else if(worker.state==='redundant'){cleanup();reject(Error('worker unavailable'));}}
   worker.addEventListener('statechange',check);check();
  });
 }
 button.addEventListener('click',async()=>{
  if(busy)return;
  if(navigator.onLine===false){message('目前沒有網路，仍可收聽已儲存的書；連網後再更新 App。');return;}
  const cancel=document.getElementById('offline-cancel');
  if(cancel&&!cancel.hidden){message('請先完成或暫停離線儲存，再更新 App。');return;}
  busy=true;button.disabled=true;message('正在更新 App，已下載的書和收聽進度會保留…');
  try{
   for(const base of [libraryBase(moduleBase),...(moduleBase.href===libraryBase(moduleBase).href?[]:[moduleBase])]){
    const registration=await ensureWorker(base);await registration.update();
    await waitForActivation(registration.installing||registration.waiting);
   }
   const registration=await ensureWorker();
   await new Promise((resolve,reject)=>{
    const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();reject(Error('update timeout'));},40000);
    channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();event.data.ok?resolve():reject(Error('network'));};
    registration.active.postMessage({type:'app-refresh',library},[channel.port2]);
   });
   // Pause only once the update is ready, so the existing pause/pagehide handlers save the current position.
   document.getElementById('audio')?.pause();
   location.reload();
  }catch{busy=false;button.disabled=false;message('暫時無法更新，請連網後再試。原有書本、離線音檔和進度都保留。');}
 });
}
export async function offlineState(base=moduleBase){
 if(!('caches' in globalThis))return null;
 try{
  const shell=await caches.open(APP_CACHE),record=await shell.match(new URL('offline-state.json',base).href);
  if(!record)return null;
  const state=await record.json();if(state.version!==WORKER_VERSION)return null;
  for(const url of state.assets)if(!await shell.match(canonical(url)))return null;
  const audio=await caches.open(AUDIO_CACHE);
  for(const url of state.chunks)if(!await audio.match(url))return null;
  return state;
 }catch{return null;}
}
export async function setupOffline({file,id}){
 const get=name=>document.getElementById(name),save=get('offline-save'),cancel=get('offline-cancel'),remove=get('offline-remove'),status=get('offline-status'),progress=get('offline-progress');
 if(!save)return;
 let busy=false,registration,watchdog=null,activePort=null,generation=0,lastContact=0;
 function finish(){busy=false;clearInterval(watchdog);watchdog=null;activePort?.close();activePort=null;}
 async function refresh(){
  if(busy)return;
  const state=await offlineState();
  save.hidden=!!state;remove.hidden=!state;cancel.hidden=true;progress.hidden=true;save.disabled=false;remove.disabled=false;
  status.textContent=state?`已可離線收聽 · 整本約 ${Math.ceil(state.bytes/1e6)} MB`:'尚未儲存整本書；出發前可先存到這台手機。';
  save.textContent='儲存供離線收聽';
 }
 save.addEventListener('click',async()=>{
  if(busy)return;busy=true;const token=++generation;lastContact=Date.now();save.disabled=true;remove.hidden=true;status.textContent='正在準備離線儲存…';
  watchdog=setInterval(()=>{
   if(!busy||document.hidden||Date.now()-lastContact<45000)return;
   generation++;finish();save.disabled=false;cancel.hidden=true;progress.hidden=true;save.textContent='繼續離線儲存';status.textContent='儲存已暫停或連線中斷，已存的部分會保留；請點繼續。';
  },5000);
  try{
   if(!('caches' in globalThis)||!('serviceWorker' in navigator))throw Error('unsupported');
   await navigator.storage?.persist?.().catch(()=>false);
   await ensureWorker(libraryBase(moduleBase));registration=await ensureWorker();
   const channel=new MessageChannel();activePort=channel.port1;cancel.hidden=false;progress.hidden=false;progress.value=0;progress.max=1;
   channel.port1.onmessage=async event=>{
    if(token!==generation)return;lastContact=Date.now();
    const message=event.data;
    if(message.type==='progress'){
     progress.max=message.total;progress.value=message.done;
     status.textContent=`正在儲存 ${Math.floor(message.done/message.total*100)}% · ${Math.ceil(message.bytes/1e6)} / ${Math.ceil(message.totalBytes/1e6)} MB，請保持此頁開啟。`;
     return;
    }
    if(message.type==='ready'){
     finish();await refresh();
     if(!await offlineState()){status.textContent='儲存尚未完整，請再點一次繼續。';save.hidden=false;}
     return;
    }
    if(message.type==='cancelled'||message.type==='error'){
     finish();save.disabled=false;cancel.hidden=true;progress.hidden=true;
     save.textContent='繼續離線儲存';
     status.textContent=message.type==='cancelled'?'儲存已暫停，下次可接著存。':message.code==='QuotaExceededError'?'手機可用儲存空間不足，請騰出空間後再繼續。':'儲存未完成，已存的部分會保留；請連網後再繼續。';
    }
   };
   registration.active.postMessage({type:'offline-save',file,id},[channel.port2]);
  }catch{
   finish();save.disabled=false;cancel.hidden=true;status.textContent='暫時無法準備離線儲存，請連網並使用 Safari 普通瀏覽模式再試。';
  }
 });
 cancel.addEventListener('click',()=>{registration?.active?.postMessage({type:'offline-cancel'});cancel.disabled=true;status.textContent='正在暫停儲存…';setTimeout(()=>{cancel.disabled=false;},500);});
 remove.addEventListener('click',async()=>{
  remove.disabled=true;
  try{
   registration=await ensureWorker();const channel=new MessageChannel();
   channel.port1.onmessage=async event=>{channel.port1.close();if(event.data.ok)await refresh();else{remove.disabled=false;status.textContent='暫時無法移除，請稍後再試。';}};
   registration.active.postMessage({type:'offline-remove',file},[channel.port2]);
  }catch{remove.disabled=false;status.textContent='暫時無法移除，請稍後再試。';}
 });
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
 await refresh();
}
