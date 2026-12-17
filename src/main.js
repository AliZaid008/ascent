import * as THREE from 'three';
import { Engine } from './core/engine.js';
import { ui, $ } from './core/ui.js';
import { audio } from './core/audio.js';
import { input } from './core/input.js';
import { settings } from './core/settings.js';
import { fmtTime, shared } from './core/util.js';
import { LADDER, nextBuilt } from './ladder.js';
import { Morph } from './world/morph.js';

const params = new URLSearchParams(location.search);
if (['low', 'high', 'auto'].includes(params.get('q'))) settings.set('quality', params.get('q'));
const engine = new Engine($('stage'));
window.__ascent = { engine, settings };
Object.defineProperty(window.__ascent, 'level', { get: () => level });

let title = null;     // the reef doubles as the title backdrop
let level = null;     // whatever is being played
let levelIndex = 0;
let screenBeforeSettings = 'title';
let checkpoint = { score: 0, elapsed: 0 };
let wasLocked = false;
let morph = null;     // the change scene, kept behind the next intro
function dropMorph() { morph?.dispose(); morph = null; }

const numStr = i => String(i + 1).padStart(2, '0');
const romans = ['I', 'II', 'III', 'IV', 'V'];

// ---------- boot ----------
async function boot() {
  try {
    const Reef = await LADDER[0].load();
    title = new Reef(engine);
    await title.build(p => ui.boot(p * 0.95, p < 0.4 ? 'Shaping the reef' : p < 0.8 ? 'Waking the fish' : 'Lighting the water'));
    title.state = 'attract';
    wire(title);
    engine.setView(title);
    engine.start();
    // let a few frames compile shaders behind the loader
    await new Promise(r => setTimeout(r, 600));
    ui.boot(1, 'Ready');
    await new Promise(r => setTimeout(r, 250));
    ui.show('boot', false);
    if (params.get('level')) return quickStart(params.get('level'), +(params.get('ch') || 0));
    showTitle();
  } catch (e) {
    console.error(e);
    ui.boot(1, 'Something went wrong loading the game. Try reloading.');
  }
}

function wire(lv) {
  lv.onPause = pause;
  lv.onFail = fail;
  lv.onComplete = complete;
  // levels move themselves on to their next chapter; a retry should come back to that one
  const start = lv.start.bind(lv);
  lv.start = ch => { if (level === lv) checkpoint = { score: lv.score, elapsed: lv.elapsed, chapter: ch }; return start(ch); };
}

// ---------- audio unlock on first gesture ----------
const unlock = () => {
  if (audio.ctx) return;
  audio.init();
  audio.setEnabled(settings.get('sound') === 'on');
  audio.ambience('water');
  audio.music(98);
};
addEventListener('pointerdown', unlock, { once: false });
addEventListener('keydown', unlock, { once: false });

// ---------- title ----------
function refreshTitle() {
  const records = settings.get('records');
  const cleared = LADDER.filter(f => records[f.id]).length;
  $('rank-num').innerHTML = `${cleared}<i>/${LADDER.length}</i>`;
  $('rank-bar').innerHTML = LADDER.map(f => `<b class="${records[f.id] ? 'on' : ''}"></b>`).join('');
  const total = Object.values(records).reduce((a, r) => a + (r.score || 0), 0);
  $('rank-score').textContent = `Best total ${total.toLocaleString('en-US')}`;
  const next = nextPlayable();
  $('begin-label').textContent = cleared ? 'Continue' : 'Play';
  $('begin-sub').textContent = `${numStr(next)} · ${LADDER[next].place}`;
  { const open = LADDER.filter((f, i) => canPlay(i)).length; $('ladder-sub').textContent = open >= LADDER.length ? `All ${LADDER.length} forms open` : `${open} of ${LADDER.length} open`; }
}
function nextPlayable() {
  const records = settings.get('records');
  for (let i = 0; i < LADDER.length; i++) if (LADDER[i].load && !records[LADDER[i].id]) return i;
  return 0;
}
function showTitle() {
  input.enabled = false;
  if (level && level !== title) { level.dispose(); level = null; }
  dropMorph();
  title.state = 'attract'; title.setVisibility(0);
  title.plankton.forEach(p => { p.alive = true; p.g.visible = true; });
  title.player.size = 1; title.player.obj.scale.setScalar(1);
  title.score = 0; title.elapsed = 0; title.combo = 1;
  engine.setView(title);
  if (audio.ctx) { audio.ambience('water'); audio.music(98); }
  engine.grade.uniforms.uHurt.value = 0;
  ui.cine(false);
  refreshTitle();
  ui.only('title');
}

document.addEventListener('click', e => {
  const go = e.target.closest('[data-go]');
  if (!go) return;
  const where = go.dataset.go;
  if (where === 'forms') showForms();
  else if (where === 'settings') { screenBeforeSettings = $('pause').classList.contains('on') ? 'pause' : 'title'; showSettings(); }
  else if (where === 'title') showTitle();
  else if (where === 'back') { if (screenBeforeSettings === 'pause') ui.only('pause'); else showTitle(); }
});

$('btn-begin').onclick = () => openIntro(nextPlayable());

// ---------- ladder ----------
let selected = 0;
function showForms() {
  const records = settings.get('records');
  $('ladder').innerHTML = LADDER.map((f, i) => {
    const rec = records[f.id];
    const soon = !f.load, locked = !soon && !canPlay(i);
    const right = soon ? '<span class="lock">Coming</span>' : locked ? '<span class="lock">Locked</span>' :
      `<span class="st">${[0, 1, 2].map(k => `<i class="${rec && rec.stars > k ? 'on' : ''}"></i>`).join('')}</span>`;
    return `<li data-i="${i}" class="${soon ? 'soon' : ''} ${locked ? 'locked' : ''}"><span class="n">${numStr(i)}</span><span><span class="nm">${f.name}</span><span class="pl">${f.place}</span></span>${right}</li>`;
  }).join('');
  $('forms-count').textContent = `${Object.keys(records).length} of ${LADDER.length} cleared`;
  $('ladder').querySelectorAll('li').forEach(li => {
    li.onmouseenter = () => preview(+li.dataset.i);
    li.onclick = () => { preview(+li.dataset.i); if (canPlay(+li.dataset.i)) openIntro(+li.dataset.i); else audio.beep(220); };
  });
  preview(Math.min(nextPlayable(), LADDER.length - 1), true);
  ui.only('forms');
  // sixteen rows don't fit, so open the list where the next form to play is
  requestAnimationFrame(() => $('ladder').querySelector('li.sel')?.scrollIntoView({ block: 'center' }));
}
// a form opens once every playable form below it is cleared
function canPlay(i) {
  if (!LADDER[i].load) return false;
  if (params.has('all')) return true;
  const records = settings.get('records');
  if (records[LADDER[i].id]) return true;
  // a form added below one already cleared is open too, so older saves keep what they had
  if (LADDER.slice(i + 1).some(f => records[f.id])) return true;
  // otherwise the playable form just below has to be cleared
  for (let k = i - 1; k >= 0; k--) if (LADDER[k].load) return !!records[LADDER[k].id];
  return true;
}
function preview(i, force) {
  if (i === selected && !force) return;
  selected = i;
  const f = LADDER[i], rec = settings.get('records')[f.id];
  $('ladder').querySelectorAll('li').forEach(li => li.classList.toggle('sel', +li.dataset.i === i));
  $('pv-num').textContent = numStr(i);
  $('pv-place').textContent = f.place;
  $('pv-name').textContent = f.name;
  $('pv-text').textContent = f.text;
  $('pv-move').textContent = f.move;
  $('pv-gift').textContent = f.gift;
  $('pv-best').textContent = rec ? rec.score.toLocaleString('en-US') : '—';
  const btn = $('pv-play');
  btn.querySelector('span').textContent = !f.load ? 'In the works' : canPlay(i) ? 'Play' : 'Clear the form below';
  btn.disabled = !canPlay(i);
  btn.style.opacity = canPlay(i) ? 1 : 0.45;
  const pv = document.querySelector('.preview'); pv.classList.remove('swap'); void pv.offsetWidth; pv.classList.add('swap');
}
$('pv-play').onclick = () => { if (canPlay(selected)) openIntro(selected); };

// ---------- settings ----------
function showSettings() {
  document.querySelectorAll('.seg').forEach(seg => {
    const k = seg.dataset.key;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === settings.get(k)));
  });
  ui.only('settings');
}
document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => {
  const k = b.parentElement.dataset.key, v = b.dataset.v;
  if (settings.get(k) === v) return;
  settings.set(k, v);
  b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  if (k === 'quality') { engine.autoLow = false; engine.rebuild(); }
  if (k === 'sound') audio.setEnabled(v === 'on');
}));
$('btn-reset').onclick = () => {
  if (!confirm('Clear all progress and scores in this browser?')) return;
  settings.reset(); refreshTitle(); ui.hud.toast?.('Progress cleared');
};

// ---------- intro ----------
async function openIntro(i) {
  levelIndex = i;
  const f = LADDER[i];
  const Cls = await f.load();
  const meta = Cls.meta || title.meta;
  $('intro-num').textContent = numStr(i);
  $('intro-place').textContent = f.place;
  $('intro-title').textContent = f.name;
  $('intro-text').textContent = f.text;
  $('intro-controls').innerHTML = ui.keys(meta.controls);
  const gifts = settings.get('gifts');
  $('intro-gifts').innerHTML = gifts.length ? gifts.map(g => `<li>${g}</li>`).join('') : '<li class="none">Nothing yet. Every form you clear leaves you one gift.</li>';
  ui.only('intro');
}

$('intro-go').onclick = () => enter(levelIndex);

async function enter(i, chapter = 0) {
  const f = LADDER[i];
  ui.show('intro', false);
  if (settings.get('mouselook') === 'on') engine.canvas.requestPointerLock?.();
  if (f.id === 'fish') { if (morph) { engine.setView(title); dropMorph(); } level = title; }
  else {
    await ui.fade(true);
    const Cls = await f.load();
    level = new Cls(engine);
    await level.build();
    wire(level);
    engine.setView(level);
    dropMorph();
    ui.fade(false);
  }
  audio.ambience(level.ambience || 'water');
  audio.music(level.musicRoot || 98);
  level.score = 0; level.elapsed = 0; level.combo = 1;
  level.hudScore();
  ui.hud.setForm(numStr(i));
  ui.hud.abilities([]);
  ui.only('hud');
  input.enabled = true;
  checkpoint = { score: 0, elapsed: 0 };
  startChapter(chapter);
}

async function startChapter(ch) {
  checkpoint = { score: level.score, elapsed: level.elapsed, chapter: ch };
  await level.start(ch);
  const ab = level.abilityList ? level.abilityList() : level.dashUnlocked ? [{ id: 'dash', key: 'Shift', name: 'Dash' }] : [];
  ui.hud.abilities(ab);
}

async function quickStart(id, ch) {
  const i = Math.max(0, LADDER.findIndex(f => f.id === id));
  levelIndex = i;
  await enter(i, ch);
}

// ---------- pause ----------
function pause() {
  if (!level || level.state !== 'play') return;
  level.state = 'paused';
  input.enabled = false;
  document.exitPointerLock?.();
  $('pause-title').textContent = LADDER[levelIndex].place;
  $('pause-keys').innerHTML = ui.keys(level.meta.controls);
  ui.show('pause');
  audio.ui();
}
function resume() {
  ui.show('pause', false);
  input.enabled = true;
  if (settings.get('mouselook') === 'on') engine.canvas.requestPointerLock?.();
  setTimeout(() => { if (level) level.state = 'play'; }, 120);
}
$('p-resume').onclick = resume;
$('p-restart').onclick = () => { ui.show('pause', false); retry(); };
$('p-forms').onclick = () => { ui.show('pause', false); showTitle(); showForms(); };
addEventListener('keydown', e => {
  if (e.code === 'Escape' && $('pause').classList.contains('on')) resume();
  else if (e.code === 'Escape' && ($('forms').classList.contains('on') || $('settings').classList.contains('on'))) {
    if ($('settings').classList.contains('on') && screenBeforeSettings === 'pause') ui.only('pause'); else showTitle();
  }
  if (e.code === 'KeyR' && $('fail').classList.contains('on')) retry();
});
document.addEventListener('pointerlockchange', () => {
  const locked = !!document.pointerLockElement;
  if (!locked && wasLocked && level?.state === 'play' && !level.hacking) pause();
  wasLocked = locked;
});
// hint to click when mouse steering is on but the pointer isn't locked
setInterval(() => {
  const show = level?.state === 'play' && settings.get('mouselook') === 'on' && !input.locked && !params.has('level');
  $('lock-hint').classList.toggle('on', !!show);
}, 300);

// ---------- fail and retry ----------
function fail(text, title) {
  if (!level || level.state === 'fail') return;
  level.state = 'fail';
  input.enabled = false;
  document.exitPointerLock?.();
  audio.hurt();
  $('fail-title').textContent = title || ['Eaten', 'Gone', 'Caught'][Math.random() * 3 | 0];
  $('fail-text').textContent = text || '';
  setTimeout(() => ui.show('fail'), 500);
}
async function retry() {
  ui.show('fail', false);
  level.score = checkpoint.score; level.elapsed = checkpoint.elapsed; level.combo = 1; level.hudScore();
  engine.grade.uniforms.uHurt.value = 0;
  input.enabled = true;
  if (settings.get('mouselook') === 'on') engine.canvas.requestPointerLock?.();
  await ui.fade(true);
  startChapter(checkpoint.chapter ?? level.chapter);
  ui.fade(false);
}
$('fail-retry').onclick = retry;
$('fail-forms').onclick = () => { ui.show('fail', false); showTitle(); showForms(); };

// ---------- clear ----------
async function complete() {
  const f = LADDER[levelIndex];
  // out of play first: letting go of the pointer below would otherwise open the pause menu over the results
  if (level) level.state = 'cleared';
  input.enabled = false;
  document.exitPointerLock?.();
  const stars = level.stars();
  const time = level.elapsed;
  const { newBest } = settings.record(f.id, time, level.score, stars);
  settings.clear(f.id, time, f.gift, levelIndex);
  $('end-kicker').textContent = newBest ? 'Form cleared · New best' : 'Form cleared';
  $('end-title').textContent = f.place;
  $('end-stats').innerHTML = `<div><span class="mono dim">Score</span><b data-count="${level.score}">0</b></div><div><span class="mono dim">Time</span><b>${fmtTime(time)}</b></div><div><span class="mono dim">Par</span><b>${fmtTime(level.meta.par)}</b></div>`;
  $('end-gift').innerHTML = `<span class="gem"></span><span><span class="mono dim">Gift kept</span><br><b>${f.gift}</b></span>`;
  const ni = nextBuilt(levelIndex), next = LADDER[ni];
  $('end-next').querySelector('span').textContent = next ? `Become ${next.name}` : 'The end';
  $('end-next').style.display = next ? '' : 'none';
  // the last form closes the whole climb, so the results read as an ending, not just another clear
  const last = !next && levelIndex === LADDER.length - 1;
  $('end').classList.toggle('finale', last);
  if (last) {
    const kept = new Set(settings.get('gifts'));
    const all = LADDER.filter(x => kept.has(x.gift)).length;
    $('end-kicker').textContent = all === LADDER.length ? 'The climb is over · Every gift kept' : 'The climb is over';
    $('end-ladder').innerHTML = `<p>${numStr(LADDER.length - 1)} forms, from a fish on the reef to a street that switched its own lights back on.</p><ol>${LADDER.map((x, k) => `<li class="${kept.has(x.gift) ? 'on' : ''}" style="animation-delay:${1.6 + k * 0.07}s"><span class="mono">${numStr(k)}</span>${x.gift}</li>`).join('')}</ol>`;
  } else $('end-ladder').innerHTML = '';
  ui.only('end');
  ui.fade(false);
  // stars land one by one, score counts up
  const st = [...$('end-stars').children];
  st.forEach(s => s.classList.remove('show', 'on'));
  st.forEach((s, k) => setTimeout(() => { s.classList.add('show'); if (k < stars) { s.classList.add('on'); audio.chime(523 * Math.pow(2, k * 4 / 12)); } }, 500 + k * 380));
  const b = $('end-stats').querySelector('[data-count]'), target = +b.dataset.count, t0 = performance.now();
  const count = () => { const k = Math.min(1, (performance.now() - t0) / 1400), e = 1 - Math.pow(1 - k, 3); b.textContent = Math.round(target * e).toLocaleString('en-US'); if (k < 1) requestAnimationFrame(count); };
  count();
}
$('end-replay').onclick = () => { ui.show('end', false); enter(levelIndex); };
$('end-forms').onclick = () => { showTitle(); showForms(); };
$('end-next').onclick = async () => {
  const ni = nextBuilt(levelIndex), from = LADDER[levelIndex], next = LADDER[ni];
  if (!next) { showTitle(); showForms(); return; }
  input.enabled = false;
  ui.show('end', false);
  await ui.fade(true);
  try {
    const m = new Morph(engine);
    await m.build(from.id, next.id);
    engine.setView(m);
    if (level && level !== title) { level.dispose(); level = null; }
    dropMorph(); morph = m;
    ui.fade(false);
    await m.play(() => ui.card(`${numStr(levelIndex)} / ${numStr(ni)}`, next.name, `${from.name} leaves you ${from.gift}.`, 2600));
  } catch (e) { console.warn('change scene failed', e); ui.fade(false); }
  openIntro(ni);
};

boot();
