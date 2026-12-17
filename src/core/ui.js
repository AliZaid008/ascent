import { audio } from './audio.js';

const $ = id => document.getElementById(id);
export { $ };

let current = new Set();
export const ui = {
  show(id, on = true) { const el = $(id); if (!el) return; el.classList.toggle('on', on); on ? current.add(id) : current.delete(id); },
  only(...ids) { document.querySelectorAll('.screen.on').forEach(s => { if (!ids.includes(s.id)) s.classList.remove('on'); }); ids.forEach(i => this.show(i)); },
  cine(on) { document.body.classList.toggle('cine', on); },
  fade(on, white = false) { const f = $('fade'); f.classList.toggle('white', white); f.classList.toggle('on', on); return new Promise(r => setTimeout(r, 900)); },
  boot(p, note) { $('boot').querySelector('.boot-line i').style.transform = `scaleX(${p})`; if (note) $('boot').querySelector('.boot-note').textContent = note; },

  // HUD
  hud: {
    setForm(t) { $('hud-form').textContent = t; },
    chapter(t) { $('hud-chapter').textContent = t; },
    obj(t) { const el = $('hud-obj'); if (el.textContent === t) return; el.style.opacity = 0; setTimeout(() => { el.textContent = t; el.style.opacity = 1; }, 250); },
    ticks(n, total) {
      const el = $('hud-ticks');
      if (!total) { el.innerHTML = ''; return; }
      if (el.children.length !== total) el.innerHTML = '<i></i>'.repeat(total);
      [...el.children].forEach((c, i) => c.classList.toggle('on', i < n));
    },
    time(t) { $('hud-time').textContent = t; },
    vital(v, label) { const m = $('hud-vital'); m.firstChild.style.transform = `scaleX(${Math.max(0, v)})`; m.classList.toggle('low', v < 0.3); if (label) $('hud-vlabel').textContent = label; },
    meter2(v, label) {
      const m = $('hud-m2'), l = $('hud-m2label');
      const hide = v === null;
      m.classList.toggle('hidden', hide); l.classList.toggle('hidden', hide);
      if (!hide) { m.firstChild.style.transform = `scaleX(${Math.max(0, Math.min(1, v))})`; if (label) l.textContent = label; }
    },
    abilities(list) {
      $('hud-abilities').innerHTML = list.map(a => `<div class="abil" data-id="${a.id}"><div class="ring"><svg viewBox="0 0 50 50"><circle class="bg" cx="25" cy="25" r="23"/><circle class="fg" cx="25" cy="25" r="23"/></svg><kbd>${a.key}</kbd></div><span class="t">${a.name}</span></div>`).join('');
    },
    ability(id, frac, pulse) {
      const el = document.querySelector(`.abil[data-id="${id}"]`); if (!el) return;
      el.querySelector('.fg').style.strokeDashoffset = 145 * (1 - frac);
      el.classList.toggle('ready', frac >= 1);
      if (pulse) { el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }
    },
    prompt(html) { const el = $('hud-prompt'); if (html) el.innerHTML = html; el.classList.toggle('on', !!html); },
    alert(t, warn = false, ms = 2200) {
      const el = $('hud-alert'); el.textContent = t; el.classList.toggle('warn', warn); el.classList.add('on');
      clearTimeout(this._at); this._at = setTimeout(() => el.classList.remove('on'), ms);
    },
    toast(t, ms = 3200) { const el = $('hud-toast'); el.textContent = t; el.classList.add('on'); clearTimeout(this._tt); this._tt = setTimeout(() => el.classList.remove('on'), ms); },
    clear() { this.prompt(null); $('hud-alert').classList.remove('on'); $('hud-toast').classList.remove('on'); },
  },

  async card(num, title, text, ms = 3600) {
    $('card-num').textContent = num; $('card-title').textContent = title; $('card-text').textContent = text || '';
    this.cine(true);
    this.show('card');
    audio.chime(440);
    // long chapter notes get time to be read, but never hold the start back for long
    const read = Math.min(7000, 1600 + (text || '').length * 26);
    await new Promise(r => setTimeout(r, Math.max(ms, read)));
    this.show('card', false);
    this.cine(false);
  },

  keys(list) { return list.map(([k, t]) => `<li>${k.split('+').map(x => `<kbd>${x}</kbd>`).join(' ')} <span>${t}</span></li>`).join(''); },
};

// little sounds on every button
document.addEventListener('pointerenter', e => { if (e.target.closest?.('.btn, .link, #ladder li')) audio.hover(); }, true);
document.addEventListener('click', e => { if (e.target.closest?.('.btn, .link, .seg button')) audio.ui(); }, true);
