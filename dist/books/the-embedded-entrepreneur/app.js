import { setupOffline, setupUpdate } from './offline.js?v=resume-1';
import { book } from './book.js';
import { continuous } from './continuous.js';
import { STORAGE_KEY, restoreState, clampPosition, overallProgress } from './state.js';
import { tracks } from './tracks.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
// Keep home-screen controls below the iPhone status bar, including with old CSS.
document.querySelectorAll('.topbar').forEach(header => {
  if (window.matchMedia?.('(max-width:720px)').matches) {
    header.style.height = 'calc(90px + env(safe-area-inset-top,0px))';
    header.style.paddingTop = 'calc(8px + env(safe-area-inset-top,0px))';
  }
});
// Older cached HTML also needs an explicit library destination after upgrading.
document.querySelectorAll('.topbar a.brand').forEach(link => {
  const target = new URL(link.href); target.searchParams.set('library', '1'); link.href = target.href;
});
document.querySelectorAll('.cover').forEach(cover => {
  const image = document.createElement('img');
  image.alt = book.title + ' book cover'; image.decoding = 'async';
  image.addEventListener('load', () => { cover.replaceChildren(image); cover.classList.add('has-image');
    // Also fit correctly when an older page stylesheet remains on the phone.
    cover.style.cssText='padding:0;aspect-ratio:auto;background:transparent;transform:none';
    image.style.cssText='display:block;width:100%;height:auto'; });
  image.src = new URL('./cover.jpg', location.href).href;
});
let storageAvailable = true;
let raw = null;
try { raw = localStorage.getItem(STORAGE_KEY); } catch { storageAvailable = false; }
let state = restoreState(raw, tracks);
let switching = false;
let pendingSeek = null;
let dragging = false;
let lastSave = 0;
let waiting = false;
let playRequest = 0;
let confirmedPlaying = false;
let lastPlaybackTime = 0;
let lastProgressAt = Date.now();
function mediaPosition(seconds, index = state.track) { return continuous ? continuous.offsets[index] + seconds : seconds; }
function chapterAt(seconds) {
  let index = 0;
  while (index + 1 < tracks.length && seconds >= continuous.offsets[index + 1]) index++;
  return index;
}
let hadSavedPosition = !!raw && (state.positions[state.track] || 0) > 0;

function time(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function duration() { return continuous ? tracks[state.track].seconds : Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : tracks[state.track].seconds; }
function position() { return pendingSeek !== null ? pendingSeek : clampPosition((audio.currentTime || 0) - (continuous ? continuous.offsets[state.track] : 0), duration()); }
function save(capture = true) {
  if (switching) return;
  if (capture) state.positions[state.track] = clampPosition(position(), duration());
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    localStorage.setItem('suiting-last-session-v1', JSON.stringify({bookId:book.id}));
    storageAvailable = true;
    $('save-note').textContent = '进度已记在这台 iPhone · 下次接着听';
  } catch {
    storageAvailable = false;
    $('save-note').textContent = '浏览器暂时无法保存进度，请使用 Safari 普通浏览模式';
  }
  lastSave = Date.now();
}
function renderProgress() {
  if (!dragging) {
    const current = clampPosition(position(), duration());
    $('seek').max = duration();
    $('seek').value = current;
    $('seek').style.setProperty('--progress', `${current / duration() * 100}%`);
    $('seek').setAttribute('aria-valuetext', `${Math.floor(current / 60)} 分 ${Math.floor(current % 60)} 秒`);
    $('current-time').textContent = time(current);
    $('remaining-time').textContent = `−${time(duration() - current)}`;
  }
  const percentage = overallProgress(state, tracks);
  $('overall-label').textContent = percentage + '%';
  $('overall-bar').style.width = percentage + '%';
  document.querySelectorAll('.chapter-row').forEach((row, index) => {
    const active = index === state.track;
    row.classList.toggle('active', active);
    const button = row.querySelector('button');
    if (active) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
    const label = row.querySelector('.track-position');
    const bar = row.querySelector('.track-mini-progress');
    const saved = active ? position() : state.positions[index] || 0;
    const complete = state.completed.includes(index);
    label.hidden = !active || saved < 1;
    label.textContent = complete ? '已听完' : `听至 ${time(saved)}`;
    bar.hidden = !active || saved < 1;
    bar.firstElementChild.style.width = `${clampPosition(saved, tracks[index].seconds) / tracks[index].seconds * 100}%`;
    const number = row.querySelector('.track-number');
    number.innerHTML = active ? '<svg class="playing-icon"><use href="#i-sound"/></svg>' : complete ? '<svg><use href="#i-check"/></svg>' : tracks[index].number;
  });
  updateMediaPosition();
}
function renderPlayback() {
  const active = !audio.paused && !audio.ended;
  const playing = active && confirmedPlaying && !waiting;
  $('play-symbol').setAttribute('href', active ? '#i-pause' : '#i-play');
  $('play').setAttribute('aria-label', active ? '暂停' : position() > 0 ? '继续播放' : '播放');
  $('play').setAttribute('aria-busy', String(waiting || (active && !confirmedPlaying)));
  $('play-caption').textContent = waiting ? '正在加载音档…' : active && !confirmedPlaying ? '正在开始播放…' : playing ? '正在收听' : audio.ended && state.track === tracks.length - 1 ? '全书已听完 · 可重新收听本章' : hadSavedPosition || position() > 0 ? '继续上次的收听' : '开始收听';
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : active ? 'none' : 'paused';
}
function clearError() { $('error').hidden = true; }
function showError(message) { waiting = false; $('error-message').textContent = message; $('error').hidden = false; renderPlayback(); }
function updateMediaPosition() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try { navigator.mediaSession.setPositionState({duration: duration(), playbackRate: audio.playbackRate, position: clampPosition(position(), duration())}); } catch {}
}
function setMediaMetadata() {
  if (!('mediaSession' in navigator) || !('MediaMetadata' in window)) return;
  navigator.mediaSession.metadata = new MediaMetadata({title: `${tracks[state.track].label} · ${tracks[state.track].title}`, artist: book.author, album: book.title, artwork: [{src: new URL('./cover-artwork.jpg', location.href).href, sizes: '512x512', type: 'image/jpeg'}]});
}
function applySeek() {
  if (pendingSeek === null || audio.readyState < 1) return;
  try {
    audio.currentTime = mediaPosition(clampPosition(pendingSeek, duration()));
    pendingSeek = null;
  } catch { /* iOS may wait for loadeddata before accepting a seek. */ }
  renderProgress();
}
async function play() {
  clearError();
  const request = ++playRequest;
  if (audio.ended || (!continuous && position() >= duration() - 0.2)) {
    pendingSeek = 0;
    state.positions[state.track] = 0;
    state.completed = state.completed.filter(i => i !== state.track);
    applySeek();
    save();
  }
  waiting = true;
  confirmedPlaying = false;
  lastPlaybackTime = audio.currentTime || 0;
  lastProgressAt = Date.now();
  renderPlayback();
  applySeek();
  // Invoke play directly in the gesture/ended call stack for Safari.
  try {
    await audio.play();
    if (request !== playRequest) return;
    waiting = false;
    renderPlayback();
  } catch (error) {
    if (request !== playRequest || error.name === 'AbortError') return;
    showError(error.name === 'NotAllowedError' ? '已准备好这一章，请点播放继续收听。' : '音档暂时无法播放。请检查网络后重试，收听位置会保留。');
  }
}
function selectTrack(index, autoplay = false, {fromEnded = false} = {}) {
  if (index < 0 || index >= tracks.length) return;
  save();
  switching = true;
  ++playRequest;
  state.track = index;
  let saved = clampPosition(state.positions[index], tracks[index].seconds);
  if (fromEnded || (autoplay && saved >= tracks[index].seconds - 1)) {
    saved = 0;
    state.completed = state.completed.filter(i => i !== index);
  }
  pendingSeek = saved;
  state.positions[index] = saved;
  const source = new URL('./media/' + (continuous ? continuous.file : tracks[index].file), location.href).href;
  const reload = audio.src !== source;
  if (reload) { audio.pause(); audio.src = source; audio.load(); confirmedPlaying = false; }
  audio.playbackRate = state.speed;
  renderChapter();
  clearError();
  waiting = false;
  hadSavedPosition = saved > 0;
  switching = false;
  if (!reload) applySeek();
  renderProgress();
  renderPlayback();
  save(false);
  if (autoplay) void play();
}
function renderChapter() {
  const index = state.track;
  const track = tracks[index];
  $('chapter-label').textContent = track.label;
  $('chapter-count').textContent = track.number ? `${track.number} / ${book.chapterCount}` : '附加内容';
  $('chapter-title').textContent = track.title;
  $('chapter-translation').textContent = track.subtitle;
  $('previous').disabled = index === 0;
  $('next').disabled = index === tracks.length - 1;
  $('speed').value = state.speed;
  setMediaMetadata();
}
// Chapter boundaries are positions within ONE native media resource. Advancing
// never changes src, pauses, loads, or invokes play, even with the page suspended.
function synchronizeChapter() {
  if (!continuous || switching || pendingSeek !== null || audio.readyState < 1) return;
  const index = chapterAt(audio.currentTime || 0);
  if (index === state.track) return;
  if (index > state.track) {
    for (let i = state.track; i < index; i++) {
      state.positions[i] = tracks[i].seconds;
      if (!state.completed.includes(i)) state.completed.push(i);
    }
  }
  state.track = index;
  hadSavedPosition = false;
  renderChapter();
}
function seekTo(seconds) {
  pendingSeek = clampPosition(seconds, duration());
  if (pendingSeek < duration() - 1) state.completed = state.completed.filter(i => i !== state.track);
  applySeek();
  state.positions[state.track] = position();
  save();
  renderProgress();
  renderPlayback();
}

tracks.forEach((track, index) => {
  const row = document.createElement('li');
  row.className = 'chapter-row';
  row.innerHTML = `<button type="button" aria-label="播放${track.label}：${track.title}"><span class="track-number">${track.number}</span><span class="track-text"><span class="track-title">${track.label}</span><span class="track-subtitle">${track.title}</span><span class="track-position" hidden></span><span class="track-mini-progress" hidden><span></span></span></span><span class="track-duration">${time(track.seconds)}</span></button>`;
  row.querySelector('button').addEventListener('click', () => {
    if (state.track === index) { if (audio.paused) void play(); else audio.pause(); }
    else selectTrack(index, true);
  });
  $('chapter-list').appendChild(row);
});
$('play').addEventListener('click', () => { if (audio.paused) void play(); else audio.pause(); });
$('rewind').addEventListener('click', () => seekTo(position() - 15));
$('forward').addEventListener('click', () => seekTo(position() + 15));
$('previous').addEventListener('click', () => selectTrack(state.track - 1, !audio.paused));
$('next').addEventListener('click', () => selectTrack(state.track + 1, !audio.paused));
$('speed').addEventListener('change', () => { state.speed = Number($('speed').value); audio.playbackRate = state.speed; save(); });
$('seek').addEventListener('input', () => {
  dragging = true;
  const value = Number($('seek').value);
  $('seek').style.setProperty('--progress', `${value / duration() * 100}%`);
  $('current-time').textContent = time(value);
  $('remaining-time').textContent = `−${time(duration() - value)}`;
});
$('seek').addEventListener('change', () => { dragging = false; seekTo(Number($('seek').value)); });
$('retry').addEventListener('click', () => {
  if (audio.error) { const saved = position(); audio.load(); pendingSeek = saved; }
  void play();
});
$('install-help').addEventListener('click', () => {
  const expanded = $('install-help').getAttribute('aria-expanded') !== 'true';
  $('install-help').setAttribute('aria-expanded', String(expanded));
  $('install-instructions').hidden = !expanded;
});
audio.addEventListener('loadedmetadata', () => { audio.playbackRate = state.speed; applySeek(); renderProgress(); });
audio.addEventListener('loadeddata', applySeek);
audio.addEventListener('timeupdate', () => {
  if (switching) return;
  synchronizeChapter();
  if (!audio.paused && !audio.seeking && audio.currentTime > lastPlaybackTime + 0.05) {
    confirmedPlaying = true; waiting = false; lastProgressAt = Date.now(); clearError();
  }
  lastPlaybackTime = audio.currentTime || 0;
  renderPlayback();
  state.positions[state.track] = clampPosition(position(), duration());
  if (Date.now() - lastSave >= 1000) save();
  renderProgress();
});
audio.addEventListener('play', () => { confirmedPlaying = false; lastPlaybackTime = audio.currentTime || 0; lastProgressAt = Date.now(); if (!switching) { renderPlayback(); save(); } });
audio.addEventListener('playing', () => { waiting = false; clearError(); renderPlayback(); });
audio.addEventListener('pause', () => { confirmedPlaying = false; if (!switching) { waiting = false; save(); renderProgress(); renderPlayback(); } });
audio.addEventListener('waiting', () => { if (!audio.paused) { waiting = true; renderPlayback(); } });
audio.addEventListener('seeking', () => { confirmedPlaying = false; waiting = !audio.paused; renderPlayback(); });
audio.addEventListener('seeked', () => { lastPlaybackTime = audio.currentTime || 0; lastProgressAt = Date.now(); if (!switching) { synchronizeChapter(); save(); renderProgress(); } });
audio.addEventListener('error', () => { if (!switching) { save(); showError('音档暂时无法读取。请检查网络后重试，进度仍会保留。'); } });
audio.addEventListener('ended', () => {
  synchronizeChapter();
  confirmedPlaying = false;
  const index = state.track;
  state.positions[index] = duration();
  if (!state.completed.includes(index)) state.completed.push(index);
  save(false);
  if (!continuous && index < tracks.length - 1) selectTrack(index + 1, true, {fromEnded: true});
  else { waiting = false; renderPlayback(); renderProgress(); }
});
document.addEventListener('visibilitychange', () => { synchronizeChapter(); save(); if (document.visibilityState === 'visible') { lastProgressAt = Date.now(); renderProgress(); renderPlayback(); } });
window.addEventListener('pagehide', () => { synchronizeChapter(); save(); });
// A bfcache restore keeps the same audio element. Repaint its controls without
// reloading the document or replacing the continuous media resource.
window.addEventListener('pageshow', () => { lastProgressAt = Date.now(); renderChapter(); renderProgress(); renderPlayback(); });
// A resolved play() promise or paused=false does not prove the playback clock moved.
setInterval(() => {
  if (document.visibilityState !== 'visible' || audio.paused || audio.ended || switching) return;
  if (Date.now() - lastProgressAt > 25000) {
    audio.pause();
    showError('播放尚未开始或已中断，请点重试继续。收听位置已保留。');
  }
}, 2000);
if ('mediaSession' in navigator) {
  const handlers = {play: () => void play(), pause: () => audio.pause(), seekbackward: e => seekTo(position() - (e.seekOffset || 15)), seekforward: e => seekTo(position() + (e.seekOffset || 15)), seekto: e => seekTo(e.seekTime), previoustrack: () => selectTrack(state.track - 1, true), nexttrack: () => selectTrack(state.track + 1, true)};
  Object.entries(handlers).forEach(([name, handler]) => { try { navigator.mediaSession.setActionHandler(name, handler); } catch {} });
}
// Do not capture the new audio element's initial zero over a restored position.
const restored = state;
switching = true;
audio.preload = 'metadata';
switching = false;
const initialIndex = restored.track;
const initialPosition = restored.positions[initialIndex] || 0;
pendingSeek = initialPosition;
selectTrack(initialIndex);
if (!raw && storageAvailable) $('save-note').textContent = '会自动记住你听到的位置';

if (continuous) void setupOffline({file:continuous.file,id:book.id});

setupUpdate();
