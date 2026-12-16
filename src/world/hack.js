import { audio } from '../core/audio.js';
import { rng } from '../core/util.js';

// The robot's hacking panel. Two kinds of lock:
//  route — turn the tiles until power runs from the source to every sink
//  gates — flip the input switches until the lamps match the pattern
// open() resolves true when the lock is solved, false if you back out.

const N = 1, E = 2, S = 4, W = 8;
const rot = m => ((m << 1) | (m >> 3)) & 15;
const DIRS = [[N, 0, -1, S], [E, 1, 0, W], [S, 0, 1, N], [W, -1, 0, E]];

function tileSVG(m) {
  const seg = [];
  if (m & N) seg.push('M50 50 V0');
  if (m & E) seg.push('M50 50 H100');
  if (m & S) seg.push('M50 50 V100');
  if (m & W) seg.push('M50 50 H0');
  const ends = [1, 2, 4, 8].filter(b => m & b).length;
  return `<svg viewBox="0 0 100 100"><path class="w" d="${seg.join(' ')}"/><path class="f" d="${seg.join(' ')}"/>${ends === 1 ? '<rect class="n" x="36" y="36" width="28" height="28"/>' : '<circle class="n" cx="50" cy="50" r="9"/>'}</svg>`;
}

// ---------- route puzzle ----------
function makeRoute(w, h, sinks, seed) {
  const R = rng(seed);
  const cells = new Array(w * h).fill(0);
  const at = (x, y) => y * w + x;
  const src = { x: 0, y: (R() * h) | 0 };
  const outs = [];
  // carve one wandering path from the source to a sink on the right edge
  const carve = (start, goalY) => {
    for (let tries = 0; tries < 200; tries++) {
      const path = [start], seen = new Set([at(start.x, start.y)]);
      let c = start;
      while (c.x < w - 1 || c.y !== goalY) {
        const opts = DIRS.map(([, dx, dy]) => ({ x: c.x + dx, y: c.y + dy }))
          .filter(p => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h && !seen.has(at(p.x, p.y)));
        if (!opts.length) break;
        // lean towards the goal but wander
        opts.sort((a, b) => (Math.abs(a.y - goalY) - a.x * 0.8 + R() * 2.2) - (Math.abs(b.y - goalY) - b.x * 0.8 + R() * 2.2));
        c = opts[0]; path.push(c); seen.add(at(c.x, c.y));
      }
      if (c.x === w - 1 && c.y === goalY && path.length >= w + 1) return path;
    }
    return null;
  };
  const link = (a, b) => {
    for (const [bit, dx, dy, back] of DIRS) if (a.x + dx === b.x && a.y + dy === b.y) { cells[at(a.x, a.y)] |= bit; cells[at(b.x, b.y)] |= back; }
  };
  let main = null, gy = 0;
  while (!main) { gy = (R() * h) | 0; main = carve(src, gy); }
  for (let i = 1; i < main.length; i++) link(main[i - 1], main[i]);
  cells[at(src.x, src.y)] |= W;
  cells[at(main[main.length - 1].x, gy)] |= E; outs.push(gy);
  // extra sinks branch off the main line
  for (let k = 1; k < sinks; k++) {
    for (let tries = 0; tries < 60; tries++) {
      let y2 = (R() * h) | 0; if (outs.includes(y2)) continue;
      const from = main[1 + ((R() * (main.length - 2)) | 0)];
      // walk from the branch point to the edge on fresh cells only
      const used = new Set(cells.map((m, i) => m ? i : -1).filter(i => i >= 0));
      const branch = [from]; let c = from, ok = true;
      const seen = new Set([at(from.x, from.y)]);
      while (c.x < w - 1 || c.y !== y2) {
        const opts = DIRS.map(([, dx, dy]) => ({ x: c.x + dx, y: c.y + dy }))
          .filter(p => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h && !used.has(at(p.x, p.y)) && !seen.has(at(p.x, p.y)));
        if (!opts.length) { ok = false; break; }
        opts.sort((a, b) => (Math.abs(a.y - y2) - a.x + R() * 1.5) - (Math.abs(b.y - y2) - b.x + R() * 1.5));
        c = opts[0]; branch.push(c); seen.add(at(c.x, c.y));
      }
      if (!ok || branch.length < 3 || [1, 2, 4, 8].filter(b => cells[at(from.x, from.y)] & b).length > 2) continue;
      for (let i = 1; i < branch.length; i++) link(branch[i - 1], branch[i]);
      cells[at(w - 1, y2)] |= E; outs.push(y2);
      break;
    }
  }
  // fill the rest with decoys
  const decoys = [5, 3, 3, 7, 1, 5, 3];
  const sol = cells.slice();
  for (let i = 0; i < cells.length; i++) if (!cells[i]) { let m = decoys[(R() * decoys.length) | 0]; for (let r = (R() * 4) | 0; r > 0; r--) m = rot(m); cells[i] = m; }
  // scramble every tile
  const cur = cells.map(m => { for (let r = 1 + ((R() * 3) | 0); r > 0; r--) m = rot(m); return m; });
  return { w, h, src: src.y, outs, cur, sol };
}

function routeFlow(p) {
  const { w, h, cur } = p;
  const lit = new Array(w * h).fill(false);
  const at = (x, y) => y * w + x;
  if (!(cur[at(0, p.src)] & W)) return { lit, sinks: p.outs.map(() => false) };
  const q = [[0, p.src]]; lit[at(0, p.src)] = true;
  while (q.length) {
    const [x, y] = q.pop(); const m = cur[at(x, y)];
    for (const [bit, dx, dy, back] of DIRS) {
      if (!(m & bit)) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (lit[at(nx, ny)] || !(cur[at(nx, ny)] & back)) continue;
      lit[at(nx, ny)] = true; q.push([nx, ny]);
    }
  }
  const sinks = p.outs.map(y => lit[at(w - 1, y)] && !!(cur[at(w - 1, y)] & E));
  return { lit, sinks };
}

// ---------- logic circuit ----------
const OPS = {
  AND: (a, b) => a & b, OR: (a, b) => a | b, XOR: (a, b) => a ^ b,
  NAND: (a, b) => 1 - (a & b), NOT: a => 1 - a,
};

function makeGates(nIn, nOut, seed) {
  const R = rng(seed);
  for (let tries = 0; tries < 4000; tries++) {
    const layer1 = [], n1 = nOut + 1 + ((R() * 2) | 0);
    const pick = arr => arr[(R() * arr.length) | 0];
    const kinds1 = ['AND', 'OR', 'XOR', 'NOT', 'AND', 'NAND'];
    for (let i = 0; i < n1; i++) {
      const op = pick(kinds1);
      const a = (R() * nIn) | 0; let b = (R() * nIn) | 0; if (b === a) b = (a + 1) % nIn;
      layer1.push({ op, ins: op === 'NOT' ? [['i', a]] : [['i', a], ['i', b]] });
    }
    const outs = [];
    for (let i = 0; i < nOut; i++) {
      const op = pick(['AND', 'OR', 'XOR', 'AND']);
      const a = i % n1; let b = (R() * n1) | 0; if (b === a) b = (a + 1) % n1;
      outs.push({ op, ins: [['g', a], R() < 0.25 ? ['i', (R() * nIn) | 0] : ['g', b]] });
    }
    const target = outs.map(() => 1);
    const ev = bits => {
      const g = layer1.map(G => OPS[G.op](...G.ins.map(([k, j]) => bits[j])));
      return outs.map(O => OPS[O.op](...O.ins.map(([k, j]) => k === 'i' ? bits[j] : g[j])));
    };
    let count = 0, sol = 0;
    for (let s = 0; s < 1 << nIn; s++) {
      const bits = [...Array(nIn)].map((_, j) => (s >> j) & 1);
      if (ev(bits).every((v, j) => v === target[j])) { count++; sol = s; }
    }
    // every gate must matter: each input used, exactly one answer, not the starting state
    const used = new Set(layer1.flatMap(G => G.ins.map(([, j]) => j)));
    if (count === 1 && sol !== 0 && used.size === nIn && new Set(outs.flatMap(O => O.ins.filter(([k]) => k === 'g').map(([, j]) => j))).size >= Math.min(n1, nOut + 1)) {
      return { nIn, layer1, outs, target, bits: Array(nIn).fill(0), ev };
    }
  }
  throw new Error('no circuit');
}

// ---------- the panel ----------
class HackPanel {
  constructor() {
    this.el = null; this.active = false; this._resolve = null;
    this._key = e => this.key(e);
  }
  dom() {
    if (this.el) return;
    const el = document.createElement('section');
    el.id = 'hack';
    el.innerHTML = `<div class="hk-frame"><header><span class="mono" id="hk-kind">Power routing</span><b id="hk-title">Junction</b><span class="mono dim" id="hk-step"></span></header>
      <div class="hk-body" id="hk-body"></div>
      <footer class="mono dim" id="hk-help"></footer></div>`;
    document.body.appendChild(el);
    this.el = el;
  }

  open(cfg) {
    this.dom();
    this.cfg = cfg; this.active = true; this.solved = false;
    this.el.querySelector('#hk-title').textContent = cfg.title || 'Lock';
    this.el.querySelector('#hk-step').textContent = cfg.step || '';
    this.el.classList.remove('done', 'fail');
    if (cfg.kind === 'route') this.openRoute(cfg); else this.openGates(cfg);
    requestAnimationFrame(() => this.el.classList.add('on'));
    addEventListener('keydown', this._key, true);
    audio.ui?.();
    return new Promise(r => { this._resolve = r; });
  }

  close(result) {
    if (!this.active) return;
    this.active = false;
    removeEventListener('keydown', this._key, true);
    this.el.classList.remove('on');
    const r = this._resolve; this._resolve = null;
    r?.(result);
  }
  abort() { if (this.active) { this.el.classList.add('fail'); this.close(false); } }

  key(e) {
    if (!this.active) return;
    const k = e.code;
    if (k === 'Escape' || k === 'KeyE' || k === 'Tab') { e.preventDefault(); e.stopPropagation(); this.close(false); return; }
    if (this.cfg.kind === 'route') {
      const p = this.route;
      const mv = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] }[k];
      if (mv) { p.cx = Math.max(0, Math.min(p.w - 1, p.cx + mv[0])); p.cy = Math.max(0, Math.min(p.h - 1, p.cy + mv[1])); this.drawRoute(); e.preventDefault(); e.stopPropagation(); audio.hover?.(); }
      if (k === 'Space' || k === 'Enter') { this.turn(p.cy * p.w + p.cx, 1); e.preventDefault(); e.stopPropagation(); }
    } else {
      const n = parseInt(k.replace('Digit', ''), 10);
      if (n >= 1 && n <= this.gates.nIn) { this.flip(n - 1); e.preventDefault(); e.stopPropagation(); }
    }
  }

  // route
  openRoute(cfg) {
    const p = makeRoute(cfg.w, cfg.h, cfg.sinks || 1, cfg.seed || 1);
    p.cx = 0; p.cy = p.src; this.route = p;
    this.el.querySelector('#hk-kind').textContent = 'Power routing';
    this.el.querySelector('#hk-help').innerHTML = 'Click a tile to turn it · right click turns it back · <kbd>Arrows</kbd> <kbd>Space</kbd> also work · <kbd>E</kbd> leave';
    const body = this.el.querySelector('#hk-body');
    body.innerHTML = `<div class="rt" style="--w:${p.w};--h:${p.h}">
      <i class="rt-src" style="--y:${p.src}"></i>${p.outs.map((y, j) => `<i class="rt-sink" data-j="${j}" style="--y:${y}"></i>`).join('')}
      <div class="rt-grid">${p.cur.map((m, i) => `<button class="rt-t" data-i="${i}" style="--r:0deg">${tileSVG(m)}</button>`).join('')}</div></div>`;
    p.turns = p.cur.map(() => 0);
    p.base = p.cur.slice();
    body.querySelectorAll('.rt-t').forEach(b => {
      b.addEventListener('click', () => this.turn(+b.dataset.i, 1));
      b.addEventListener('contextmenu', e => { e.preventDefault(); this.turn(+b.dataset.i, -1); });
    });
    this.drawRoute();
  }
  turn(i, dir) {
    const p = this.route; if (this.solved) return;
    p.turns[i] += dir;
    let m = p.base[i]; for (let r = ((p.turns[i] % 4) + 4) % 4; r > 0; r--) m = rot(m);
    p.cur[i] = m;
    p.cx = i % p.w; p.cy = (i / p.w) | 0;
    audio.tick?.() ?? audio.hover?.();
    this.drawRoute();
  }
  drawRoute() {
    const p = this.route, body = this.el.querySelector('#hk-body');
    const { lit, sinks } = routeFlow(p);
    body.querySelectorAll('.rt-t').forEach((b, i) => {
      b.style.setProperty('--r', `${p.turns[i] * 90}deg`);
      b.classList.toggle('on', lit[i]);
      b.classList.toggle('cur', i === p.cy * p.w + p.cx);
    });
    body.querySelectorAll('.rt-sink').forEach((s, j) => s.classList.toggle('on', sinks[j]));
    body.querySelector('.rt-src').classList.add('on');
    const n = sinks.filter(Boolean).length;
    if (n > (this._lastSinks ?? 0)) audio.chime?.(523 + n * 80);
    this._lastSinks = n;
    if (sinks.every(Boolean)) this.win();
  }

  // gates
  openGates(cfg) {
    const g = makeGates(cfg.inputs, cfg.outputs, cfg.seed || 1);
    this.gates = g;
    this.el.querySelector('#hk-kind').textContent = 'Logic lock';
    this.el.querySelector('#hk-help').innerHTML = `Flip the switches until every lamp is lit · <kbd>1</kbd>–<kbd>${g.nIn}</kbd> or click · <kbd>E</kbd> leave`;
    this.drawGates(true);
  }
  flip(j) {
    if (this.solved) return;
    this.gates.bits[j] ^= 1; audio.grab?.();
    this.drawGates();
  }
  drawGates(first) {
    const g = this.gates, body = this.el.querySelector('#hk-body');
    const W = 560, rowsIn = g.nIn, rows1 = g.layer1.length, rowsO = g.outs.length;
    const H = Math.max(rowsIn, rows1, rowsO) * 62 + 20;
    const yAt = (n, i) => 10 + (H - 20) * (i + 0.5) / n;
    const X = [52, 220, 388, 520];
    const vals1 = g.layer1.map(G => OPS[G.op](...G.ins.map(([, j]) => g.bits[j])));
    const valsO = g.outs.map(O => OPS[O.op](...O.ins.map(([k, j]) => k === 'i' ? g.bits[j] : vals1[j])));
    const wire = (x1, y1, x2, y2, on) => `<path class="gw${on ? ' on' : ''}" d="M${x1} ${y1} C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}"/>`;
    let s = '';
    g.layer1.forEach((G, i) => {
      const y = yAt(rows1, i);
      G.ins.forEach(([, j], k) => { s += wire(X[0] + 26, yAt(rowsIn, j), X[1] - 34, y + (G.ins.length > 1 ? (k ? 9 : -9) : 0), g.bits[j]); });
    });
    g.outs.forEach((O, i) => {
      const y = yAt(rowsO, i);
      O.ins.forEach(([kind, j], k) => {
        const from = kind === 'i' ? [X[0] + 26, yAt(rowsIn, j), g.bits[j]] : [X[1] + 34, yAt(rows1, j), vals1[j]];
        s += wire(from[0], from[1], X[2] - 34, y + (k ? 9 : -9), from[2]);
      });
      s += wire(X[2] + 34, y, X[3] - 16, y, valsO[i]);
    });
    g.layer1.forEach((G, i) => { const y = yAt(rows1, i); s += `<g class="gg${vals1[i] ? ' on' : ''}" transform="translate(${X[1]} ${y})"><rect x="-34" y="-17" width="68" height="34"/><text y="5">${G.op}</text></g>`; });
    g.outs.forEach((O, i) => { const y = yAt(rowsO, i); s += `<g class="gg${valsO[i] ? ' on' : ''}" transform="translate(${X[2]} ${y})"><rect x="-34" y="-17" width="68" height="34"/><text y="5">${O.op}</text></g>`; });
    g.outs.forEach((O, i) => { const y = yAt(rowsO, i); s += `<g class="gl${valsO[i] ? ' on' : ''}" transform="translate(${X[3]} ${y})"><circle r="14"/><circle class="core" r="6"/></g>`; });
    g.bits.forEach((b, j) => { const y = yAt(rowsIn, j); s += `<g class="gs${b ? ' on' : ''}" data-j="${j}" transform="translate(${X[0]} ${y})"><rect x="-26" y="-15" width="52" height="30" rx="15"/><circle cx="${b ? 11 : -11}" r="10"/><text x="-44" y="5">${j + 1}</text></g>`; });
    body.innerHTML = `<svg class="gt" viewBox="0 0 ${W} ${H}" style="height:${H}px">${s}</svg>`;
    body.querySelectorAll('.gs').forEach(el => el.addEventListener('click', () => this.flip(+el.dataset.j)));
    const lit = valsO.filter(Boolean).length;
    if (!first && lit > (this._lastLit ?? 0)) audio.chime?.(523 + lit * 70);
    this._lastLit = lit;
    if (valsO.every((v, i) => v === g.target[i])) this.win();
  }

  win() {
    if (this.solved) return;
    this.solved = true;
    this.el.classList.add('done');
    audio.chime?.(784); setTimeout(() => audio.chime?.(1046), 120);
    setTimeout(() => this.close(true), 650);
  }
}

export const hack = new HackPanel();
