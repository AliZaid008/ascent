// Keyboard and mouse state, polled once per frame by whatever is playing.
export const input = {
  keys: new Set(),
  pressed: new Set(),
  mouse: { dx: 0, dy: 0, down: false, clicked: false, x: 0, y: 0 },
  locked: false,
  enabled: false,
  down(code) { return this.keys.has(code); },
  hit(code) { return this.pressed.has(code); },
  any(...codes) { return codes.some(c => this.keys.has(c)); },
  axis(neg, pos) { return (this.any(...pos) ? 1 : 0) - (this.any(...neg) ? 1 : 0); },
  endFrame() { this.pressed.clear(); this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.clicked = false; },
};

addEventListener('keydown', e => {
  if (e.repeat) return;
  input.keys.add(e.code);
  input.pressed.add(e.code);
  if (input.enabled && ['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => input.keys.delete(e.code));
addEventListener('blur', () => input.keys.clear());
addEventListener('mousemove', e => {
  input.mouse.x = e.clientX; input.mouse.y = e.clientY;
  if (input.locked) { input.mouse.dx += e.movementX; input.mouse.dy += e.movementY; }
  else if (input.mouse.down && input.enabled) { input.mouse.dx += e.movementX * 0.6; input.mouse.dy += e.movementY * 0.6; }
});
addEventListener('mousedown', e => { if (e.button === 0) { input.mouse.down = true; input.mouse.clicked = true; } if (e.button === 2) input.pressed.add('Mouse2'); });
addEventListener('mouseup', e => { if (e.button === 0) input.mouse.down = false; });
addEventListener('contextmenu', e => { if (input.enabled) e.preventDefault(); });
document.addEventListener('pointerlockchange', () => { input.locked = !!document.pointerLockElement; });
