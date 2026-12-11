import { prepareLibrary, offlineState, setupUpdate } from './offline.js?v=resume-1';
setupUpdate({library:true});
if(window.matchMedia?.('(max-width:760px)').matches){
 document.querySelectorAll('main').forEach(main=>{main.style.paddingTop='calc(25px + env(safe-area-inset-top,0px))';});
}
const KEY_STORE='suiting-library-key-v1';
const byId=id=>document.getElementById(id);
const base=new URL('./',location.href);
function bytes(hex){return /^[a-f0-9]{64}$/i.test(hex||'')?new Uint8Array(hex.match(/../g).map(x=>parseInt(x,16))):null;}
function saved(book){try{return JSON.parse(localStorage.getItem(book.progressKey)||'null');}catch{return null;}}
function progress(book){const s=saved(book);if(!s)return {percent:0,label:'开始收听'};const seconds=book.tracks.map((t,i)=>s.completed?.includes(i)?t:Math.max(0,Math.min(Number(s.positions?.[i])||0,t)));const done=seconds.reduce((a,b)=>a+b,0),total=book.tracks.reduce((a,b)=>a+b,0);const current=Math.max(0,Math.min(Number(s.track)||0,book.tracks.length-1)),position=Number(s.positions?.[current])||0;return {percent:Math.min(100,Math.round(done/total*100)),label:done>0?`继续收听 · 第 ${current+1} 个音档 ${Math.floor(position/60)}:${String(Math.floor(position%60)).padStart(2,'0')}`:'开始收听'};}
function fitCover(art,cover){
 // Keep images contained even when a phone has the pre-cover stylesheet cached.
 art.style.cssText='width:clamp(64px,20vw,104px);max-width:104px;min-width:0;min-height:0;flex-shrink:0;padding:0;display:block;overflow:hidden;background:transparent';
 cover.width=104;
 cover.style.cssText='display:block;width:100%;max-width:100%;height:auto;object-fit:contain;border-radius:3px';
}
let books=[],filtered=[],offlineMode=false;
// Only a fresh launch resumes. An explicit trip to the library remains browsable.
let resumeOnLaunch=new URL(location.href).searchParams.get('library')!=='1';
async function resumeLastBook(){
 if(!resumeOnLaunch)return false;
 resumeOnLaunch=false;
 let last;try{last=JSON.parse(localStorage.getItem('suiting-last-session-v1')||'null');}catch{return false;}
 const book=books.find(book=>book.id===last?.bookId);
 if(!book)return false;
 const target=new URL(book.playerPath,base);
 if(target.origin!==base.origin||!target.pathname.startsWith(base.pathname)||target.pathname===base.pathname)return false;
 if(offlineMode&&!await offlineState(target))return false;
 target.hash='key='+book.key;
 byId('status').textContent='正在回到上次的收聽位置…';
 location.replace(target.href);
 return true;
}
function draw(){const query=byId('search').value.trim().toLocaleLowerCase();filtered=books.filter(b=>(b.title+' '+b.author).toLocaleLowerCase().includes(query));byId('books').replaceChildren();byId('count').textContent=books.length+' 本有声书';byId('empty').hidden=filtered.length>0;for(const book of filtered){const card=document.createElement('a');card.className='book-card';card.style.overflow='hidden';card.href=new URL(book.playerPath,base).href+'#key='+book.key;const p=progress(book);const art=document.createElement('div');art.className='book-art';art.textContent=book.title;const cover=document.createElement('img');cover.alt=book.title+' book cover';cover.decoding='async';cover.addEventListener('load',()=>{fitCover(art,cover);art.replaceChildren(cover);art.classList.add('has-image');});cover.src=new URL('./cover.jpg',new URL(book.playerPath,base)).href;const content=document.createElement('div');content.className='book-content';const title=document.createElement('h2');title.textContent=book.title;const author=document.createElement('p');author.className='author';author.textContent=book.author;const details=document.createElement('p');details.className='details';details.textContent=book.trackCount+' 个音档 · '+Math.round(book.seconds/60)+' 分钟';const bar=document.createElement('div');bar.className='book-bar';const fill=document.createElement('span');fill.style.width=p.percent+'%';bar.append(fill);const action=document.createElement('p');action.className='action';action.textContent=p.label;content.append(title,author,details,bar,action);const badge=document.createElement('p');badge.className='offline-badge';badge.textContent='正在確認離線資料…';content.append(badge);
let available=false,checked=false;
offlineState(new URL(book.playerPath,base)).then(state=>{available=!!state;checked=true;badge.className='offline-badge'+(available?' ready':'');badge.textContent=available?'已可離線收聽':offlineMode?'尚未儲存，連網後才可聽':'尚未儲存離線音檔';card.setAttribute('aria-disabled',String(offlineMode&&!available));});
card.addEventListener('click',event=>{if(offlineMode&&!available){event.preventDefault();byId('status').textContent=checked?'這本書尚未儲存到手機，請連網後先儲存供離線收聽。':'正在確認離線資料，請稍候再點。';}});
card.append(art,content);byId('books').append(card);}}
function candidates(){
 const values=[new URLSearchParams(location.hash.slice(1)).get('key')];
 for(const name of [KEY_STORE,'suiting-private-link-v1','suiting-private-link:'+base.pathname]){
  try{values.push(localStorage.getItem(name));}catch{}
 }
 return [...new Set(values.filter(value=>bytes(value)))];
}
let loading=false;
async function start(){
 if(loading)return;
 loading=true;byId('unlock').hidden=true;byId('retry').hidden=true;
 try{
  const keys=candidates();
  if(!keys.length){byId('status').textContent='首次使用，请打开一次你的专属书库链接。这台设备会记住访问。';byId('unlock').hidden=false;return;}
  await prepareLibrary();
  const response=await fetch(new URL('library.bin',base),{cache:'no-store'});
  offlineMode=response.headers.get('X-Suiting-Offline')==='1'||navigator.onLine===false;
  if(!response.ok)throw Error('network');
  const sealed=new Uint8Array(await response.arrayBuffer());
  let unlocked=null;
  for(const hex of keys){
   try{
    const key=await crypto.subtle.importKey('raw',bytes(hex),'AES-GCM',false,['decrypt']);
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.subarray(0,12),additionalData:new TextEncoder().encode('suiting-library-v1')},key,sealed.subarray(12));
    unlocked={hex,data:JSON.parse(new TextDecoder().decode(plain))};break;
   }catch{}
  }
  if(!unlocked){byId('status').textContent='这台设备保存的访问资料无法解锁书库，请使用原来的专属链接恢复。';byId('unlock').hidden=false;return;}
  if(unlocked.data.version!==1||!Array.isArray(unlocked.data.books))throw Error('catalog');
  books=unlocked.data.books;
  try{localStorage.setItem(KEY_STORE,unlocked.hex);}catch{}
  if(await resumeLastBook())return;
  byId('status').textContent=offlineMode?'離線書庫：選擇標示「已可離線收聽」的書即可播放。':'选一本书，从上次的地方继续。新书会自动加入这里。';
  byId('search-box').hidden=false;draw();
 }catch{
  byId('status').textContent=books.length?'暂时无法更新书库，先显示已打开的书。网络恢复后会自动重试。':'暂时无法连接书库，访问资料仍保留，请稍后重试。';
  byId('retry').hidden=false;
 }finally{loading=false;}
}
byId('search').addEventListener('input',draw);
byId('retry').addEventListener('click',()=>void start());
byId('unlock').addEventListener('submit',e=>{e.preventDefault();try{const link=new URL(byId('private-url').value.trim());const key=new URLSearchParams(link.hash.slice(1)).get('key');if(!bytes(key))throw Error();location.hash='key='+key;void start();}catch{byId('status').textContent='请粘贴完整的专属书库链接。';}});
window.addEventListener('pageshow',event=>{if(event.persisted||!books.length)void start();});
window.addEventListener('online',()=>void start());
window.addEventListener('offline',()=>void start());
document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(books.length)draw();else void start();}});
void start();
