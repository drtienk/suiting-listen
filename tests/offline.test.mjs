import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createCipheriv,randomBytes,webcrypto} from 'node:crypto';
const source=fs.readFileSync(new URL('../dist/sw.js',import.meta.url),'utf8');
const ui=fs.readFileSync(new URL('../dist/offline.js',import.meta.url),'utf8').replace(/^export /gm,'').replace("new URL('./',import.meta.url)","new URL(__base)");
const root='https://example.test/suiting-listen/';
const server=new Map(),stores=new Map(),keys=new Map(),fetches=[];
let online=true,quotaURL=null;
const asURL=value=>typeof value==='string'?value:value.url||value.href;
const canonical=value=>{const u=new URL(asURL(value));u.search='';u.hash='';if(u.pathname.endsWith('/'))u.pathname+='index.html';return u.href;};
const caches={async open(name){
 if(!stores.has(name))stores.set(name,new Map());const map=stores.get(name);
 return {async match(url){return map.get(asURL(url))?.clone();},async put(url,response){
  if(quotaURL&&asURL(url).includes(quotaURL))throw new DOMException('Full','QuotaExceededError');
  // Consume the body so a premature or truncated response cannot accidentally pass.
  const body=await response.arrayBuffer();map.set(asURL(url),new Response(body,{status:response.status,headers:response.headers}));
 },async delete(url){return map.delete(asURL(url));}};
}};
const indexedDB={open(){const request={};queueMicrotask(()=>{
 request.result={close(){},transaction(){const tx={objectStore(){return {get(key){const r={};queueMicrotask(()=>{r.result=keys.get(key);r.onsuccess?.();});return r;},put(value,key){keys.set(key,value);queueMicrotask(()=>tx.oncomplete?.());}};}};return tx;}};request.onsuccess?.();
});return request;}};
async function fetchFixture(request){
 const url=asURL(request);fetches.push(url);if(!online)throw new TypeError('Offline');
 const item=server.get(canonical(url));return item?new Response(item.body,{headers:item.headers}):new Response('Missing',{status:404});
}
function worker(base){
 const events={};
 const context=vm.createContext({self:{location:{href:base+'sw.js?v=offline-1'},addEventListener(name,fn){(events[name]??=[]).push(fn);},skipWaiting:async()=>{},clients:{claim:async()=>{}}},URL,Request,Response,Headers,ReadableStream,Uint8Array,TextEncoder,crypto:webcrypto,AbortController,setTimeout,clearTimeout,indexedDB,caches,fetch:fetchFixture,console});
 vm.runInContext(source,context);
 const call=(code)=>vm.runInContext(code,context);
 async function message(data,port={postMessage(){}}){const waits=[];for(const fn of events.message||[])fn({data,ports:[port],waitUntil:p=>waits.push(p)});await Promise.all(waits);}
 async function request(url,headers={}){let response;for(const fn of events.fetch||[])fn({request:new Request(url,{headers}),respondWith:p=>{assert(!response,'only one fetch handler');response=p;}});assert(response,'request must be handled by worker');return response;}
 return {base,call,message,request};
}
function put(url,body,contentType='text/plain'){server.set(canonical(url),{body,headers:{'Content-Type':contentType}});}
for(const file of ['index.html','library.js','library.css','offline.js','library.bin','icon.svg','apple-touch-icon.png'])put(root+file,'library '+file);
const books=[];
for(const slug of ['root','mom','embedded']){
 const base=slug==='root'?root:root+'books/'+slug+'/',w=worker(base),key=randomBytes(32),plain=randomBytes(255),chunks=[],chunkSize=64,assetBase='https://raw.githubusercontent.com/test/'+slug+'/';
 for(let n=0;n<4;n++){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from('full-book-v1.mp3:'+n));
  const sealed=Buffer.concat([iv,c.update(plain.subarray(n*chunkSize,(n+1)*chunkSize)),c.final(),c.getAuthTag()]);
  const name=n+'.bin';chunks.push(name);put(assetBase+name,sealed,'application/octet-stream');
 }
 for(const url of w.call('bookAssets()'))if(!server.has(canonical(url)))put(url,'shell '+url);
 put(base+'locked/index.json',JSON.stringify({version:1,chunkSize,tracks:{'full-book-v1.mp3':{size:plain.length,chunks,assetBase}}}),'application/json');
 await w.message({type:'unlock',key:[...key]});
 books.push({base,w,key,plain,chunks:chunks.map(name=>assetBase+name)});
}
async function availability(base){const context=vm.createContext({__base:base,URL,caches,console});vm.runInContext(ui,context);return vm.runInContext('offlineState()',context);}
// Explicit offline downloads authenticate each block and cache every shell asset.
for(const book of books){
 const messages=[];await book.w.message({type:'offline-save',file:'full-book-v1.mp3',id:book.base},{postMessage:m=>messages.push(m)});
 assert.equal(messages.at(-1).type,'ready');assert(await availability(book.base));
 assert.equal(messages.filter(m=>m.type==='ready').length,1);
}
console.log('All three books finish only after encrypted audio, the library, and player assets are stored.');
const savedKeys=keys.size;
put(books[2].base+'app.js','updated player');
let updateReply;
await books[2].w.message({type:'app-refresh'},{postMessage:message=>updateReply=message});
assert.equal(updateReply.ok,true);
for(const book of books)assert(await availability(book.base));
assert.equal(keys.size,savedKeys);
assert.equal(await (await (await caches.open('suiting-app-offline-v1')).match(books[2].base+'app.js')).text(),'updated player');
online=false;updateReply=null;
await books[2].w.message({type:'app-refresh'},{postMessage:message=>updateReply=message});
assert.equal(updateReply.ok,false);
for(const book of books)assert(await availability(book.base));
assert.equal(keys.size,savedKeys);
console.log('App refresh updates the shell without removing downloaded books or keys; a failed offline update preserves them.');
// Discard all worker memory: reopening must read persistent keys, indexes and blocks.
online=false;
for(const book of books){
 const beforePageFetches=fetches.length;
 const cold=worker(book.base),page=await cold.request(book.base===root?root+'player.html':book.base);
 assert.equal(page.status,200);assert.equal(fetches.length,beforePageFetches,'saved page opens immediately without a network round trip');
 const response=await cold.request(book.base+'media/full-book-v1.mp3',{Range:'bytes=58-133'});
 assert.equal(response.status,206);assert.deepEqual(Buffer.from(await response.arrayBuffer()),book.plain.subarray(58,134));
 for(const asset of cold.call('bookAssets()'))assert.equal((await cold.request(asset)).status,200);
}
const library=await worker(root).request(root);assert.equal(library.status,200);assert.match(await library.text(),/library index.html/);
console.log('Cold offline reopen: original library bookmark, all player modules, persistent keys, and cross-block audio seeking passed.');
// Availability is determined by actual cache contents, not a stale ready flag.
const missing=books[2].chunks[2],audio=await caches.open('suiting-encrypted-v1');await audio.delete(missing);assert.equal(await availability(books[2].base),null);
let messages=[];await worker(books[2].base).message({type:'offline-save',file:'full-book-v1.mp3',id:'embedded'},{postMessage:m=>messages.push(m)});assert.equal(messages.at(-1).type,'error');assert(!messages.some(m=>m.type==='ready'));
online=true;const before=fetches.filter(u=>u.startsWith('https://raw.')).length;messages=[];
await worker(books[2].base).message({type:'offline-save',file:'full-book-v1.mp3',id:'embedded'},{postMessage:m=>messages.push(m)});
assert.equal(messages.at(-1).type,'ready');assert.equal(fetches.filter(u=>u.startsWith('https://raw.')).length-before,1);assert(await availability(books[2].base));
console.log('Evicted/incomplete blocks are never marked ready; reconnect resumes only the missing block.');
// Removing one book must not remove another book or any saved key.
const keyCount=keys.size;await books[1].w.message({type:'offline-remove',file:'full-book-v1.mp3'});
assert.equal(await availability(books[1].base),null);assert(await availability(books[0].base));assert(await availability(books[2].base));assert.equal(keys.size,keyCount);
// A full storage device cannot produce a false successful download.
quotaURL=books[1].chunks[0];messages=[];
await worker(books[1].base).message({type:'offline-save',file:'full-book-v1.mp3',id:'mom'},{postMessage:m=>messages.push(m)});
assert.equal(messages.at(-1).code,'QuotaExceededError');assert(!messages.some(m=>m.type==='ready'));assert.equal(await availability(books[1].base),null);quotaURL=null;
console.log('Removing one offline book preserves other books and access; quota failure cannot report success.');
// Cancel and retry retain usable partial blocks; no ready message can race cancellation.
messages=[];const cancelling=worker(books[1].base);let cancelled=false;
await cancelling.message({type:'offline-save',file:'full-book-v1.mp3',id:'mom'},{postMessage:m=>{messages.push(m);if(m.type==='progress'&&m.done>0&&!cancelled){cancelled=true;void cancelling.message({type:'offline-cancel'});}}});
assert.equal(messages.at(-1).type,'cancelled');assert(!messages.some(m=>m.type==='ready'));assert.equal(await availability(books[1].base),null);
messages=[];await worker(books[1].base).message({type:'offline-save',file:'full-book-v1.mp3',id:'mom'},{postMessage:m=>messages.push(m)});assert.equal(messages.at(-1).type,'ready');
console.log('Cancellation and resumed download passed without premature readiness.');
