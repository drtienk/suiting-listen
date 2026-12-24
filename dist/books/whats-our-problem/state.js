import { book } from './book.js';
export const STORAGE_KEY = 'suiting-progress:' + book.id;
export const SPEEDS = [0.8, 1, 1.15, 1.25, 1.5];
export function emptyState() { return { version: 1, track: book.startTrack, positions: {}, completed: [], speed: 1 }; }
export function clampPosition(value, duration) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(value, duration)) : 0;
}
export function restoreState(raw, tracks) {
  const fallback = emptyState();
  if (!raw) return fallback;
  try {
    const data = JSON.parse(raw);
    if (!data || data.version !== 1) return fallback;
    const state = emptyState();
    if (Number.isInteger(data.track) && data.track >= 0 && data.track < tracks.length) state.track = data.track;
    if (SPEEDS.includes(data.speed)) state.speed = data.speed;
    if (data.positions && typeof data.positions === 'object') {
      tracks.forEach((t, i) => { state.positions[i] = clampPosition(data.positions[i], t.seconds); });
    }
    if (Array.isArray(data.completed)) state.completed = [...new Set(data.completed.filter(i => Number.isInteger(i) && i >= 0 && i < tracks.length))];
    return state;
  } catch { return fallback; }
}
export function overallProgress(state, tracks) {
  const total = tracks.reduce((sum, t) => sum + t.seconds, 0);
  const listened = tracks.reduce((sum, t, i) => sum + (state.completed.includes(i) ? t.seconds : clampPosition(state.positions[i], t.seconds)), 0);
  return total ? Math.min(100, Math.round(100 * listened / total)) : 0;
}
