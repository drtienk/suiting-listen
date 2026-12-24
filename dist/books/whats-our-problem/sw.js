const DB_NAME='suiting-audio-v1';
const CACHE_NAME='suiting-encrypted-v1';
const base=new URL('./',self.location.href);
let importedKey=null;
let indexPromise;
function database(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB_NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore('keys');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function readKey(){if(importedKey)return importedKey;const db=await database();const raw=await new Promise((resolve,reject)=>{const r=db.transaction('keys').objectStore('keys').get(base.pathname);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();if(!raw)return null;importedKey=await crypto.subtle.importKey('raw',new Uint8Array(raw),'AES-GCM',false,['decrypt']);return importedKey;}
async function saveKey(bytes){const db=await database();await new Promise((resolve,reject)=>{const t=db.transaction('keys','readwrite');t.objectStore('keys').put(Array.from(bytes),base.pathname);t.oncomplete=resolve;t.onerror=()=>reject(t.error);});db.close();importedKey=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);}
self.addEventListener('install',event=>{event.waitUntil((async()=>{await Promise.all(libraryAssets().map(url=>shellResponse(new Request(url,{cache:'no-store'})).catch(()=>null)));await self.skipWaiting();})());});
self.addEventListener('activate',event=>{event.waitUntil(self.clients.claim());});
self.addEventListener('message',event=>{
 if(event.data?.type!=='unlock')return;
 event.waitUntil((async()=>{try{await saveKey(new Uint8Array(event.data.key));event.ports[0]?.postMessage({ok:true});}catch{event.ports[0]?.postMessage({ok:false});}})());
});
async function index(){if(!indexPromise)indexPromise=shellResponse(new Request(new URL('locked/index.json',base))).then(r=>{if(!r.ok)throw Error('Audio index unavailable');return r.json();}).catch(e=>{indexPromise=null;throw e;});return indexPromise;}
async function encryptedChunk(name,meta){
 const config=await index();const assetBase=meta.assetBase||config.assetBase;const url=assetBase?new URL(name,assetBase).href:new URL('locked/'+name,base).href;const cache=await caches.open(CACHE_NAME);const cached=await cache.match(url);if(cached)return cached.arrayBuffer();
 const response=await fetch(url);if(!response.ok)throw Error('Audio chunk unavailable');
 try{await cache.put(url,response.clone());}catch{}return response.arrayBuffer();
}
async function decodeChunk(meta,file,chunkIndex,key){const sealed=new Uint8Array(await encryptedChunk(meta.chunks[chunkIndex],meta));return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.subarray(0,12),additionalData:new TextEncoder().encode(file+':'+chunkIndex)},key,sealed.subarray(12)));}
async function audioResponse(request,file){
 try{
  const key=await readKey();if(!key)return new Response('Open your private listening link to unlock.',{status:401});
  const data=await index(),meta=data.tracks[file];if(!meta)return new Response('Not found',{status:404});
  let start=0,end=meta.size-1;const header=request.headers.get('Range');
  if(header){const match=/^bytes=(\d*)-(\d*)$/.exec(header);if(!match||(!match[1]&&!match[2]))return new Response(null,{status:416,headers:{'Content-Range':`bytes */${meta.size}`}});
   if(!match[1])start=Math.max(0,meta.size-Number(match[2]));else{start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
   if(start>end||start>=meta.size)return new Response(null,{status:416,headers:{'Content-Range':`bytes */${meta.size}`}});
  }
  const headers={'Content-Type':'audio/mpeg','Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Cache-Control':'no-store'};
  if(header)headers['Content-Range']=`bytes ${start}-${end}/${meta.size}`;
  if(request.method==='HEAD')return new Response(null,{status:header?206:200,headers});
  let offset=start;let cancelled=false;
  const stream=new ReadableStream({async pull(controller){if(cancelled)return;try{
   if(offset>end){controller.close();return;}
   const i=Math.floor(offset/data.chunkSize),block=await decodeChunk(meta,file,i,key);if(cancelled)return;
   const blockStart=i*data.chunkSize;const low=offset-blockStart,high=Math.min(block.length,end-blockStart+1);
   controller.enqueue(block.slice(low,high));offset=blockStart+high;if(offset>end)controller.close();
  }catch(error){controller.error(error);}},cancel(){cancelled=true;}});
  return new Response(stream,{status:header?206:200,headers});
 }catch{return new Response('Unable to unlock audio.',{status:503});}
}
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);const prefix=new URL('media/',base).pathname;if(url.origin===base.origin&&url.pathname.startsWith(prefix)){const file=decodeURIComponent(url.pathname.slice(prefix.length));event.respondWith(audioResponse(event.request,file));return;}if(event.request.method==='GET'&&url.origin===base.origin&&url.pathname.startsWith(libraryBase.pathname)){event.respondWith(shellResponse(event.request));}});

const APP_VERSION='offline-1';
const APP_CACHE='suiting-app-offline-v1';
const COVER_ASSETS=["books/stand-out/cover-artwork.jpg","books/stand-out/cover.jpg","books/the-embedded-entrepreneur/cover-artwork.jpg","books/the-embedded-entrepreneur/cover.jpg","books/the-mom-test/cover-artwork.jpg","books/the-mom-test/cover.jpg","books/whats-our-problem/cover-artwork.jpg","books/whats-our-problem/cover.jpg","cover-artwork.jpg","cover.jpg"];
const libraryBase=base.pathname.includes('/books/')?new URL('../../',base):base;
let downloadJob=null;
function canonical(value){const url=new URL(value.url||value);url.hash='';url.search='';if(url.pathname.endsWith('/'))url.pathname+='index.html';return url.href;}
function libraryAssets(){return [...COVER_ASSETS,'index.html','library.js','library.css','offline.js','library.bin','icon.svg','apple-touch-icon.png'].map(file=>new URL(file,libraryBase).href);}
function bookAssets(){return [...new Set([...libraryAssets(),...[(base.href===libraryBase.href?'player.html':'index.html'),'app.js','unlock.js','offline.js','state.js','tracks.js','book.js','continuous.js','style.css','icon.svg','apple-touch-icon.png','manifest.webmanifest','locked/key-check.bin','locked/index.json'].map(file=>new URL(file,base).href)])];}
async function shellResponse(request){
 const cache=await caches.open(APP_CACHE),key=canonical(request),cached=await cache.match(key),controller=new AbortController();
 // Reopening the home-screen app must not wait for a weak connection before
 // showing its saved page. Explicit app-refresh still fetches fresh assets.
 if(cached&&/(?:\/(?:index|player)\.html|\.css)$/.test(new URL(key).pathname))return cached;
 const timer=setTimeout(()=>controller.abort(),cached?3000:12000);
 try{
  const response=await fetch(request,{signal:controller.signal,cache:'no-store'});
  if(!response.ok||response.redirected){if(cached)throw Error('Use cached asset');return response;}
  try{await cache.put(key,response.clone());}catch{}
  return response;
 }catch(error){
  if(!cached)throw error;
  const headers=new Headers(cached.headers);for(const name of ['Content-Encoding','Content-Length','Transfer-Encoding'])headers.delete(name);
  headers.set('X-Suiting-Offline','1');
  return new Response(await cached.arrayBuffer(),{status:200,headers});
 }finally{clearTimeout(timer);}
}
async function cacheAssets(assets,job){
 const cache=await caches.open(APP_CACHE);
 for(const asset of assets){
  if(job?.cancelled)throw Error('cancelled');
  const url=new URL(asset);url.searchParams.set('v',APP_VERSION);
  const response=await shellResponse(new Request(url,{cache:'no-store'}));
  if(!response.ok)throw Error('Offline page unavailable');
  // Unlike ordinary online navigation, an explicit offline save must surface quota failures.
  await cache.put(canonical(asset),response.clone());
 }
}
function chunkURL(meta,name,config){const assetBase=meta.assetBase||config.assetBase;return assetBase?new URL(name,assetBase).href:new URL('locked/'+name,base).href;}
async function validateChunk(data,key,file,n,expected){
 const bytes=new Uint8Array(data);
 if(bytes.byteLength!==expected+28)throw Error('Incomplete encrypted chunk');
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12),additionalData:new TextEncoder().encode(file+':'+n)},key,bytes.subarray(12));
 if(plain.byteLength!==expected)throw Error('Incomplete decrypted chunk');
}
async function storeChunk(cache,url,key,file,n,expected,job){
 const cached=await cache.match(url);
 if(cached){try{await validateChunk(await cached.arrayBuffer(),key,file,n,expected);return;}catch{await cache.delete(url);}}
 for(let attempt=0;attempt<3;attempt++){
  if(job.cancelled)throw Error('cancelled');
  const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,20000);
  job.controller.signal.addEventListener('abort',abort,{once:true});
  try{
   const response=await fetch(url,{signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error('Audio chunk unavailable');
   const sealed=await response.arrayBuffer();await validateChunk(sealed,key,file,n,expected);
   if(job.cancelled)throw Error('cancelled');
   await cache.put(url,new Response(sealed,{headers:{'Content-Type':'application/octet-stream'}}));return;
  }catch(error){if(job.cancelled||error.name==='QuotaExceededError'||attempt===2)throw error;}
  finally{clearTimeout(timer);job.controller.signal.removeEventListener('abort',abort);}
 }
}
function report(job,message){if(job.finished&&message.type==='progress')return;job.last=message;for(const port of job.ports){try{port.postMessage(message);}catch{}}}
async function saveOffline(file,id,job){
 try{
  const key=await readKey();if(!key)throw Error('Book is locked');
  const config=await index(),meta=config.tracks[file];if(!meta)throw Error('No continuous audio');
  const assets=bookAssets();await cacheAssets(assets,job);
  const cache=await caches.open(CACHE_NAME),urls=meta.chunks.map(name=>chunkURL(meta,name,config));
  let cursor=0,done=0,bytes=0;
  const total=urls.length,totalBytes=meta.size+28*total;
  report(job,{type:'progress',done,total,bytes,totalBytes});
  async function worker(){while(cursor<total){
   const n=cursor++;if(job.cancelled)throw Error('cancelled');
   const expected=Math.min(config.chunkSize,meta.size-n*config.chunkSize);
   try{await storeChunk(cache,urls[n],key,file,n,expected,job);}catch(error){job.controller.abort();throw error;}
   if(job.cancelled)throw Error('cancelled');
   done++;bytes+=expected+28;report(job,{type:'progress',done,total,bytes,totalBytes});
  }}
  const results=await Promise.allSettled([worker(),worker(),worker()]);
  const failure=results.find(result=>result.status==='rejected'&&result.reason.name==='QuotaExceededError')||results.find(result=>result.status==='rejected');
  if(failure)throw failure.reason;
  if(job.cancelled)throw Error('cancelled');
  const shell=await caches.open(APP_CACHE);
  for(const asset of assets)if(!await shell.match(canonical(asset)))throw Error('Offline page missing');
  for(const url of urls)if(!await cache.match(url))throw Error('Offline audio missing');
  const state={version:APP_VERSION,id,file,bytes:totalBytes,chunks:urls,assets:assets.map(canonical),savedAt:new Date().toISOString()};
  await shell.put(new URL('offline-state.json',base).href,new Response(JSON.stringify(state),{headers:{'Content-Type':'application/json'}}));
  job.finished=true;report(job,{type:'ready',bytes:totalBytes});
 }catch(error){job.finished=true;job.cancelled?report(job,{type:'cancelled'}):report(job,{type:'error',code:error.name||'Error'});job.controller.abort();}
 finally{if(downloadJob===job)downloadJob=null;}
}
async function removeOffline(file){
 if(downloadJob){downloadJob.cancelled=true;downloadJob.controller.abort();await downloadJob.promise;}
 const config=await index(),meta=config.tracks[file];if(!meta)throw Error('Missing audio index');
 const cache=await caches.open(CACHE_NAME);
 for(const name of meta.chunks)await cache.delete(chunkURL(meta,name,config));
 const shell=await caches.open(APP_CACHE);await shell.delete(new URL('offline-state.json',base).href);
 // Keep the shell, encrypted catalog, keys, progress, and other books.
}
async function refreshAppAssets(assets){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000),fresh=[];
 try{
  for(const asset of assets){
   const url=new URL(asset);url.searchParams.set('app-update',String(Date.now()));
   const response=await fetch(url,{cache:'no-store',signal:controller.signal});
   if(!response.ok||response.redirected)throw Error('Update unavailable');
   const headers=new Headers(response.headers);for(const name of ['Content-Encoding','Content-Length','Transfer-Encoding'])headers.delete(name);
   fresh.push([canonical(asset),new Response(await response.arrayBuffer(),{status:200,headers})]);
  }
  const cache=await caches.open(APP_CACHE);
  for(const [url,response] of fresh)await cache.put(url,response);
 }finally{clearTimeout(timer);}
}
self.addEventListener('message',event=>{
 const data=event.data||{},port=event.ports?.[0];
 if(data.type==='app-refresh'){
  event.waitUntil(refreshAppAssets(data.library?libraryAssets():bookAssets()).then(()=>port?.postMessage({ok:true})).catch(()=>port?.postMessage({ok:false})));
 }else if(data.type==='offline-save'){
  if(downloadJob){if(port){downloadJob.ports.add(port);if(downloadJob.last)port.postMessage(downloadJob.last);}event.waitUntil(downloadJob.promise);return;}
  const job={ports:new Set(port?[port]:[]),controller:new AbortController(),cancelled:false};downloadJob=job;
  job.promise=saveOffline(data.file,data.id,job);event.waitUntil(job.promise);
 }else if(data.type==='offline-cancel'){
  if(downloadJob){downloadJob.cancelled=true;downloadJob.controller.abort();}
 }else if(data.type==='offline-remove'){
  event.waitUntil(removeOffline(data.file).then(()=>port?.postMessage({ok:true})).catch(()=>port?.postMessage({ok:false})));
 }
});
