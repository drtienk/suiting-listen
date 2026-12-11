import { ensureWorker, WORKER_VERSION } from './offline.js?v=app-update-1';
const STORAGE='suiting-private-link:' + new URL('./', location.href).pathname;
function decodeKey(text){return /^[a-f0-9]{64}$/i.test(text)?new Uint8Array(text.match(/../g).map(x=>parseInt(x,16))):null;}
function panel(message='请打开你的专属收听链接，即可开始播放。',showForm=true){
 document.getElementById('unlock-form').hidden=!showForm;
 document.getElementById('unlock-screen').hidden=false;
 document.getElementById('unlock-message').textContent=message;
 document.getElementById('player-content').hidden=true;
}
function importLink(value){
 let candidate=value.trim();
 try{const url=new URL(candidate);candidate=new URLSearchParams(url.hash.slice(1)).get('key')||'';}catch{}
 if(!decodeKey(candidate)){document.getElementById('unlock-message').textContent='请粘贴完整的专属收听链接。';return;}
 location.hash='key='+candidate;location.reload();
}
document.getElementById('unlock-form').addEventListener('submit',event=>{event.preventDefault();importLink(document.getElementById('private-link').value);});
async function unlock(){
 try{
  const fragment=new URLSearchParams(location.hash.slice(1)).get('key');
  let value=fragment;
  if(!value){try{value=localStorage.getItem(STORAGE);}catch{}}
  const raw=decodeKey(value||'');if(!raw){panel();return;}
  if(!('serviceWorker' in navigator)||!crypto.subtle){panel('请使用 iPhone 的 Safari 打开专属收听链接。');return;}
  document.getElementById('unlock-form').hidden=true;
  document.getElementById('unlock-message').textContent='正在准备你的有声书…';
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
  const response=await fetch('./locked/key-check.bin');if(!response.ok)throw Error('network');
  const sealed=new Uint8Array(await response.arrayBuffer());
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.subarray(0,12),additionalData:new TextEncoder().encode('key-check-v1')},key,sealed.subarray(12));
  if(new TextDecoder().decode(plain)!=='listen-audio-key-v1')throw Error('key');
  const registration=await ensureWorker();
  const expectedWorker=new URL('./sw.js?v='+WORKER_VERSION,location.href).href;
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',check);reject(Error('worker'));},15000);
   function check(){if(navigator.serviceWorker.controller?.scriptURL===expectedWorker){clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange',check);resolve();}}
   navigator.serviceWorker.addEventListener('controllerchange',check);check();
  });
  await new Promise((resolve,reject)=>{
   const channel=new MessageChannel();const timeout=setTimeout(()=>reject(Error('worker')),15000);
   channel.port1.onmessage=e=>{clearTimeout(timeout);e.data.ok?resolve():reject(Error('worker'));};
   registration.active.postMessage({type:'unlock',key:Array.from(raw)},[channel.port2]);
  });
  try{localStorage.setItem(STORAGE,value);}catch{}
  // The fragment is never sent in an HTTP request; retain it for bookmarking.
  document.getElementById('unlock-screen').hidden=true;
  document.getElementById('player-content').hidden=false;
  await import('./app.js?v=app-update-1');
 }catch(error){panel(error.name==='OperationError'?'这个收听链接无法解锁音档，请使用原本的完整链接。':'暂时无法准备音档，请检查网络后重新整理页面。访问资料仍保留。',error.name==='OperationError');}
}
void unlock();
