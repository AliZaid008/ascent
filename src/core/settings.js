const KEY = 'ascent.v2';
const defaults = {
  quality: 'auto', mouselook: 'on', sound: 'on',
  unlocked: 1,               // how many forms are open
  cleared: {},               // form id -> best time in seconds
  gifts: [],                 // abilities carried forward
  records: {},               // form id -> { time, score, stars }
};

let state;
try { state = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
catch { state = { ...defaults }; }

export const settings = {
  get: k => state[k],
  set(k, v) { state[k] = v; this.save(); },
  save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} },
  reset() { const keep = { quality: state.quality, mouselook: state.mouselook, sound: state.sound }; state = { ...defaults, ...keep, cleared: {}, gifts: [], records: {} }; this.save(); },
  record(form, time, score, stars) {
    const r = state.records[form] || {};
    state.records[form] = { time: r.time ? Math.min(r.time, time) : time, score: Math.max(r.score || 0, score), stars: Math.max(r.stars || 0, stars) };
    this.save();
    return { newBest: !r.score || score > r.score };
  },
  clear(form, time, gift, index) {
    const best = state.cleared[form];
    state.cleared[form] = best ? Math.min(best, time) : time;
    if (gift && !state.gifts.includes(gift)) state.gifts.push(gift);
    state.unlocked = Math.max(state.unlocked, index + 2);
    this.save();
  },
};
