import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../dist/offline.js',import.meta.url),'utf8').replace(/^export /gm,'').replace("new URL('./',import.meta.url)","new URL(__base)");
function harness({online=true,fail=false,downloading=false,library=false}={}){
 const elements=new Map(),button={disabled:false,addEventListener(_,fn){this.click=fn;}},status={},cancel={hidden:!downloading},audio={pauses:0,pause(){this.pauses++;}};
 elements.set('app-update',button);elements.set('app-update-status',status);elements.set('offline-cancel',cancel);elements.set('audio',audio);
 const registrations=new Map(),messages=[];let reloads=0,updates=0;
 const base=library?'https://example.test/listen/':'https://example.test/listen/books/test/';
 class Channel{constructor(){this.port1={close(){}};this.port2={peer:this.port1};}}
 const navigator={onLine:online,serviceWorker:{async register(url,{scope}){
  if(!registrations.has(scope))registrations.set(scope,{scope,active:{scriptURL:url,state:'activated',postMessage(data,[port]){messages.push(data);queueMicrotask(()=>port.peer.onmessage({data:{ok:!fail}}));}},async update(){updates++;}});
  return registrations.get(scope);
 }}};
 const context=vm.createContext({__base:base,URL,navigator,document:{getElementById:id=>elements.get(id)},location:{reload(){reloads++;}},MessageChannel:Channel,setTimeout,clearTimeout,console});
 vm.runInContext(source,context);vm.runInContext('setupUpdate({library:'+library+'})',context);
 return {button,status,audio,messages,stats:()=>({reloads,updates})};
}
for(const library of [true,false]){
 const h=harness({library});await h.button.click();
 assert.equal(h.stats().reloads,1);assert.equal(h.stats().updates,library?1:2);assert.equal(h.audio.pauses,1);assert.equal(h.messages[0].type,'app-refresh');assert.equal(h.messages[0].library,library);
}
let h=harness({online:false});await h.button.click();assert.equal(h.stats().reloads,0);assert.equal(h.audio.pauses,0);assert.match(h.status.textContent,/沒有網路/);
h=harness({fail:true});await h.button.click();assert.equal(h.stats().reloads,0);assert.equal(h.audio.pauses,0);assert.equal(h.button.disabled,false);assert.match(h.status.textContent,/保留/);
h=harness({downloading:true});await h.button.click();assert.equal(h.stats().updates,0);assert.match(h.status.textContent,/暫停離線儲存/);
console.log('Library/player update buttons refresh successfully, preserve listening until ready, and handle offline, failed updates, and active downloads.');
