import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const site=path.resolve(import.meta.dirname,'../dist');
const readValue=(folder,name)=>vm.runInNewContext('('+fs.readFileSync(path.join(folder,name),'utf8').replace(/^export const \w+\s*=\s*/,'').trim().replace(/;$/,'')+')');
class Element {
  constructor(){this.events={};this.children=[];this.hidden=true;this.value='';this.textContent='';this.attributes={};this.style={setProperty(){}};this.classList={toggle(){}};this.parts={};}
  addEventListener(name,fn){(this.events[name]??=[]).push(fn);}
  emit(name){for(const fn of this.events[name]||[])fn({});}
  setAttribute(k,v){this.attributes[k]=v;}
  getAttribute(k){return this.attributes[k];}
  removeAttribute(k){delete this.attributes[k];}
  querySelector(k){return this.parts[k]??=new Element();}
  get firstElementChild(){return this.querySelector('first');}
  appendChild(row){this.children.push(row);}
}
class Audio extends Element {
  constructor(){super();this._time=0;this._src='';this.readyState=0;this.duration=NaN;this.paused=true;this.seeking=false;this.error=null;this.loads=0;this.pauses=0;this.plays=0;}
  get src(){return this._src;} set src(v){this._src=v;this._time=0;this.readyState=0;}
  get currentTime(){return this._time;} set currentTime(v){this._time=v;}
  get ended(){return this.currentTime>=this.duration;}
  load(){this.loads++;this.readyState=0;this.duration=NaN;}
  pause(){this.pauses++;if(!this.paused){this.paused=true;this.emit('pause');}}
  async play(){this.plays++;this.paused=false;this.emit('play');this.emit('playing');}
  progress(time){this._time=time;this.emit('timeupdate');}
}
function harness(folder,storage=new Map()){
 const book=readValue(folder,'book.js'),tracks=readValue(folder,'tracks.js'),continuous=readValue(folder,'continuous.js');
 const elements=new Map(),audio=new Audio(),document=new Element(),window=new Element(),timers=[];let now=100000;
 elements.set('audio',audio);document.visibilityState='visible';
 document.getElementById=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 document.createElement=()=>new Element();document.querySelectorAll=selector=>selector!=='.chapter-row'?[]:document.getElementById('chapter-list').children;
 const context=vm.createContext({book,tracks,continuous,setupOffline:async()=>{},setupUpdate:()=>{},document,window,navigator:{mediaSession:{setPositionState(s){assert(s.position>=0&&s.position<=s.duration);},setActionHandler(){}}},location:{href:'https://example.test/book/'},URL,MediaMetadata:class{},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},setInterval:fn=>timers.push(fn),Date:class extends Date{static now(){return now;}}});
 const strip=s=>s.replace(/^import .*$/gm,'').replace(/^export /gm,'');
 vm.runInContext(strip(fs.readFileSync(path.join(folder,'state.js'),'utf8')),context);
 vm.runInContext(strip(fs.readFileSync(path.join(folder,'app.js'),'utf8')),context);
 const run=code=>vm.runInContext(code,context),state=()=>JSON.parse(run('JSON.stringify(state)'));
 const metadata=()=>{audio.readyState=4;audio.duration=continuous.seconds;audio.emit('loadedmetadata');};
 return {audio,book,tracks,continuous,elements,document,window,timers,storage,run,state,metadata,advanceClock:ms=>{now+=ms;}};
}
for(const folder of [site,...fs.readdirSync(path.join(site,'books')).map(name=>path.join(site,'books',name)).filter(folder=>fs.existsSync(path.join(folder,'book.js')))]){
 const h=harness(folder);h.metadata();
 assert.equal(h.state().track,h.book.startTrack);
 assert.equal(h.audio.currentTime,h.continuous.offsets[h.book.startTrack]);
 h.run('selectTrack(0,false)');
 await h.run('play()');
 assert.notEqual(h.elements.get('play-caption').textContent,'正在收听','a fulfilled play promise alone is not proof of playback');
 const counters=[h.audio.src,h.audio.loads,h.audio.pauses,h.audio.plays];
 for(let i=1;i<h.tracks.length;i++){
  h.audio.progress(h.continuous.offsets[i]+0.25);
  assert.equal(h.state().track,i);
  assert(Math.abs(h.state().positions[i]-0.25)<0.00001);
  assert(h.state().completed.includes(i-1));
  assert.deepEqual([h.audio.src,h.audio.loads,h.audio.pauses,h.audio.plays],counters,'native chapter advancement must not reload or restart audio');
  assert.equal(h.elements.get('play-caption').textContent,'正在收听');
 }
 h.audio._time=h.continuous.seconds;h.audio.emit('ended');
 assert(h.state().completed.includes(h.tracks.length-1));assert.equal(h.audio.loads,1);
 h.run('selectTrack(1,true)');await Promise.resolve();
 const resumePosition=Math.min(20.5,h.tracks[1].seconds/2); // Epigraphs can be shorter than the usual seek.
 h.audio.progress(h.continuous.offsets[1]+resumePosition);h.audio.pause();
 const restored=harness(folder,h.storage);restored.metadata();assert.equal(restored.state().track,1);assert.equal(restored.audio.currentTime,restored.continuous.offsets[1]+resumePosition);
 await restored.run('play()');restored.document.visibilityState='hidden';
 restored.audio._time=restored.continuous.offsets[4]+2;
 const before=[restored.audio.src,restored.audio.loads,restored.audio.plays];
 restored.document.visibilityState='visible';restored.document.emit('visibilitychange');
 assert.equal(restored.state().track,4);assert.deepEqual([restored.audio.src,restored.audio.loads,restored.audio.plays],before,'resuming after background playback must synchronize chapter labels without restarting');
 restored.advanceClock(26000);restored.timers[0]();assert(restored.audio.paused);assert.equal(restored.elements.get('error').hidden,false,'a frozen clock must show a recoverable error');
 await restored.run('play()');restored.audio.progress(restored.audio.currentTime+0.4);assert.equal(restored.elements.get('error').hidden,true);assert.equal(restored.elements.get('play-caption').textContent,'正在收听');
 restored.run('selectTrack(2,false)');restored.run('seekTo(15)');assert.equal(restored.audio.currentTime,restored.continuous.offsets[2]+15);
 assert.equal(JSON.parse(restored.storage.get('suiting-last-session-v1')).bookId,h.book.id);
 const beforeResume=[restored.audio.src,restored.audio.loads,restored.audio.pauses,restored.audio.plays,restored.audio.currentTime];
 restored.window.emit('pageshow');restored.document.emit('visibilitychange');
 assert.deepEqual([restored.audio.src,restored.audio.loads,restored.audio.pauses,restored.audio.plays,restored.audio.currentTime],beforeResume,'returning to the app must keep its media and position');
 console.log(`${h.book.title}: ${h.tracks.length-1} boundaries, resume, background synchronization, chapter seek, and false-playing recovery passed.`);
}
