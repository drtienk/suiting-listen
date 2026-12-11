import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {webcrypto,randomBytes,createCipheriv} from 'node:crypto';
const source=fs.readFileSync(new URL('../dist/library.js',import.meta.url),'utf8').replace(/^import .*$/gm,'');
const key=randomBytes(32),storage=new Map([['suiting-private-link-v1',key.toString('hex')]]);
let count=3,offline=false,savedOffline=false;let responseOffline=false;
function catalog(){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from('suiting-library-v1'));const books=Array.from({length:count},(_,i)=>({id:'book-'+i,title:'Book '+i,author:'Author',playerPath:'books/'+i+'/',key:'test',tracks:[100],progressKey:'progress-'+i,trackCount:1,seconds:100}));return Buffer.concat([iv,c.update(JSON.stringify({version:1,books})),c.final(),c.getAuthTag()]);}
function element(){return {setAttribute(){},hidden:true,value:'',textContent:'',children:[],style:{},events:{},addEventListener(name,fn){this.events[name]=fn;},replaceChildren(){this.children=[];},append(...values){this.children.push(...values);}};}
function session(hash=''){
 const elements=new Map(),windowEvents={},documentEvents={},redirects=[];
 const context=vm.createContext({setupUpdate:()=>{},prepareLibrary:async()=>{},offlineState:async()=>savedOffline?{}:null,navigator:{onLine:!responseOffline},URL,URLSearchParams,Uint8Array,TextEncoder,TextDecoder,crypto:webcrypto,location:{href:'https://example.test/suiting-listen/'+hash,hash,replace:url=>redirects.push(url)},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},fetch:async()=>{if(offline)throw Error('offline');return new Response(catalog());},document:{hidden:false,getElementById:id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);},createElement:element,addEventListener:(k,v)=>documentEvents[k]=v},window:{addEventListener:(k,v)=>windowEvents[k]=v}});
 vm.runInContext(source,context);
 return {context,elements,redirects,windowEvents,documentEvents,async ready(){for(let i=0;i<100;i++){if(!vm.runInContext('loading',context))return;await new Promise(r=>setTimeout(r,2));}throw Error('test timeout');}};
}
let app=session();await app.ready();assert.equal(app.elements.get('books').children.length,3);assert.equal(storage.get('suiting-library-key-v1'),key.toString('hex'));assert.equal(app.elements.get('unlock').hidden,true);
console.log('Legacy player access migrates automatically without a link.');
app=session();await app.ready();assert.equal(app.elements.get('books').children.length,3);
console.log('Reopening the bare library URL restores saved access.');
count=4;app.windowEvents.pageshow({persisted:true});await app.ready();assert.equal(app.elements.get('books').children.length,4);assert.equal(app.elements.get('unlock').hidden,true);
console.log('Returning to the library discovers added books without re-entering a link.');
offline=true;app.windowEvents.offline();await app.ready();assert.equal(app.elements.get('unlock').hidden,true);assert.equal(app.elements.get('retry').hidden,false);assert.equal(app.elements.get('books').children.length,4);
console.log('Network failures retain access and the book list; no link prompt.');
offline=false;app.windowEvents.online();await app.ready();assert.equal(app.elements.get('retry').hidden,true);
app=session('#key='+randomBytes(32).toString('hex'));await app.ready();assert.equal(app.elements.get('unlock').hidden,true);assert.equal(app.elements.get('books').children.length,4);
console.log('Reconnection and a bad pasted fragment recover through existing valid access.');
storage.set('suiting-last-session-v1',JSON.stringify({bookId:'book-1'}));
app=session();await app.ready();assert.equal(app.redirects.length,1);assert.equal(app.redirects[0],'https://example.test/suiting-listen/books/1/#key=test');
app.documentEvents.visibilitychange();app.windowEvents.pageshow({persisted:true});await app.ready();assert.equal(app.redirects.length,1,'foreground and bfcache cannot redirect again');
app=session('?library=1');await app.ready();assert.equal(app.redirects.length,0);assert.equal(app.elements.get('books').children.length,4);
responseOffline=true;app=session();await app.ready();assert.equal(app.redirects.length,0,'unsaved book must leave offline library usable');
savedOffline=true;app=session();await app.ready();assert.equal(app.redirects.length,1,'offline saved book resumes directly');
responseOffline=false;storage.set('suiting-last-session-v1','broken');app=session();await app.ready();assert.equal(app.redirects.length,0);
storage.set('suiting-last-session-v1',JSON.stringify({bookId:'removed-book'}));app=session();await app.ready();assert.equal(app.redirects.length,0);
console.log('Cold launch restores the last book once; explicit library, offline availability, removed books and corrupt records are safe.');
storage.clear();app=session();await app.ready();assert.equal(app.elements.get('unlock').hidden,false);
console.log('Only a device with no access data shows the first-use link form.');
