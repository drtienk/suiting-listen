const DB_NAME='suiting-audio-v1';
const CACHE_NAME='suiting-encrypted-v1';
const base=new URL('./',self.location.href);
let importedKey=null;
let indexPromise;
function database(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB_NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore('keys');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function readKey(){if(importedKey)return importedKey;const db=await database();const raw=await new Promise((resolve,reject)=>{const r=db.transaction('keys').objectStore('keys').get(base.pathname);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();if(!raw)return null;importedKey=await crypto.subtle.importKey('raw',new Uint8Array(raw),'AES-GCM',false,['decrypt']);return importedKey;}
async function saveKey(bytes){const db=await database();await new Promise((resolve,reject)=>{const t=db.transaction('keys','readwrite');t.objectStore('keys').put(Array.from(bytes),base.pathname);t.oncomplete=resolve;t.onerror=()=>reject(t.error);});db.close();importedKey=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);}
self.addEventListener('install',event=>{event.waitUntil(self.skipWaiting());});
self.addEventListener('activate',event=>{event.waitUntil(self.clients.claim());});
self.addEventListener('message',event=>{
 if(event.data?.type!=='unlock')return;
 event.waitUntil((async()=>{try{await saveKey(new Uint8Array(event.data.key));event.ports[0]?.postMessage({ok:true});}catch{event.ports[0]?.postMessage({ok:false});}})());
});
async function index(){if(!indexPromise)indexPromise=fetch(new URL('locked/index.json',base)).then(r=>{if(!r.ok)throw Error('Audio index unavailable');return r.json();}).catch(e=>{indexPromise=null;throw e;});return indexPromise;}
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
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);const prefix=new URL('media/',base).pathname;if(url.origin===base.origin&&url.pathname.startsWith(prefix)){const file=decodeURIComponent(url.pathname.slice(prefix.length));event.respondWith(audioResponse(event.request,file));}});
