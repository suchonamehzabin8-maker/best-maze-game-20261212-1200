// Lanternwick Labyrinth — a timed hedge-maze at dusk.
// You are Wren, keeper of the last lantern. Each garden is a seeded maze:
// gather its brass keys, dodge the patrolling wardens and thorn patches,
// and slip through the Moon Gate. The parchment map in the corner fills in
// only where your lantern has actually been — exploration is the score,
// alongside the clock and your step count. Keyboard (WASD / arrows, Shift
// to hurry) and mouse (click a corridor and Wren pathfinds there) both play.

import { LEVELS, generateMaze, furnish, bfs, pathTo, mulberry32 } from './maze.js';
import { ensureAudio, sfx, toggleMute, isMuted } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const BASE_SEED = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;
const TILE = 46;

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize); resize();

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const fmtTime = s => {
  s = Math.max(0, s);
  const m = (s / 60) | 0, sec = s - m * 60;
  return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
};
const hash2 = (x, y) => { let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635; h = (h ^ (h >> 13)) * 1274126177; return ((h ^ (h >> 16)) >>> 0) / 4294967296; };

const store = {
  get(k, d) { try { const v = localStorage.getItem('lanternwick:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('lanternwick:' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

const G = {
  mode: 'title', // title | play | pause | map | win | lose
  levelIdx: 0, seed: BASE_SEED, maze: null, furn: null,
  player: { x: 1.5, y: 1.5, vx: 0, vy: 0, face: 1, walk: 0, tileX: 1, tileY: 1 },
  wardens: [], explored: null, particles: [], floaters: [], fireflies: [],
  keysGot: 0, gemsGot: 0, moves: 0, time: 0, hearts: 3, started: false,
  cam: { x: 0, y: 0 }, clickPath: [], clickMark: null, shake: 0, flash: 0,
  msg: '', msgT: 0, hintT: 0, thornCd: 0, warnCd: 0, stepAlt: false,
  best: store.get('best', {}), unlocked: store.get('unlocked', 0),
  stars: 0, finalTime: 0, tGlobal: 0, mouse: { x: 0, y: 0 },
};

function say(text) { statusEl.textContent = text; }
function toast(text, dur = 2.6) { G.msg = text; G.msgT = dur; say(text); }

function newLevel(idx, seed) {
  const level = LEVELS[idx];
  const rng = mulberry32(seed * 2654435761 + idx * 977 + 13);
  G.levelIdx = idx; G.seed = seed;
  G.maze = generateMaze(level.cols, level.rows, rng);
  G.furn = furnish(G.maze, level, rng);
  G.explored = new Uint8Array(G.maze.W * G.maze.H);
  const s = G.furn.start;
  G.player = { x: s.x + 0.5, y: s.y + 0.5, vx: 0, vy: 0, face: 1, walk: 0, tileX: s.x, tileY: s.y };
  G.wardens = G.furn.wardens.map((w, i) => ({
    x: w.x + 0.5, y: w.y + 0.5, path: [], repath: i * 0.7, speed: 1.55 + idx * 0.18, chase: false, phase: rng() * 6.28,
  }));
  G.keysGot = 0; G.gemsGot = 0; G.moves = 0; G.time = 0; G.hearts = 3;
  G.started = false; G.clickPath = []; G.clickMark = null;
  G.particles = []; G.floaters = []; G.shake = 0; G.flash = 0; G.thornCd = 0;
  G.cam.x = G.player.x; G.cam.y = G.player.y;
  G.fireflies = Array.from({ length: 46 }, () => ({
    x: rng() * G.maze.W, y: rng() * G.maze.H, p: rng() * 6.28, s: 0.4 + rng() * 0.9,
  }));
  reveal();
  toast(`${level.name} — find ${level.keys} brass keys, then the Moon Gate`, 3.4);
}

function reveal() {
  const { W: mw, H: mh } = G.maze;
  const px = G.player.x, py = G.player.y, R = 4.6;
  for (let y = Math.max(0, (py - R) | 0); y <= Math.min(mh - 1, py + R); y++)
    for (let x = Math.max(0, (px - R) | 0); x <= Math.min(mw - 1, px + R); x++) {
      const dx = x + 0.5 - px, dy = y + 0.5 - py;
      if (dx * dx + dy * dy <= R * R) G.explored[y * mw + x] = 1;
    }
}
const exploredPct = () => {
  let n = 0; for (const v of G.explored) n += v;
  return Math.round(100 * n / G.explored.length);
};

// ---------- input ----------
const keysDown = new Set();
window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  ensureAudio();
  if (k === 'm' && (G.mode === 'play' || G.mode === 'map')) { G.mode = G.mode === 'map' ? 'play' : 'map'; sfx.click(); return; }
  if ((k === 'p' || k === 'escape') && (G.mode === 'play' || G.mode === 'pause' || G.mode === 'map')) {
    G.mode = G.mode === 'play' ? 'pause' : 'play'; sfx.click(); return;
  }
  if (k === 'n') { toast(toggleMute() ? 'Sound off' : 'Sound on', 1.4); return; }
  if (k === 'r' && G.mode !== 'title') { newLevel(G.levelIdx, G.seed); G.mode = 'play'; return; }
  if ((k === 'enter' || k === ' ') && G.mode === 'title') { startRun(G.levelIdx); return; }
  if ((k === 'enter' || k === ' ') && (G.mode === 'win' || G.mode === 'lose')) { advance(); return; }
  if (G.mode === 'title' && /^[1-4]$/.test(k)) {
    const i = +k - 1;
    if (i <= G.unlocked) { G.levelIdx = i; newLevel(i, BASE_SEED); }
    return;
  }
  keysDown.add(k);
});
window.addEventListener('keyup', e => keysDown.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keysDown.clear());

function startRun(idx) { newLevel(idx, BASE_SEED + ((Math.random() * 100000) | 0)); G.mode = 'play'; sfx.click(); }
function advance() {
  if (G.mode === 'win' && G.levelIdx < LEVELS.length - 1) startRun(G.levelIdx + 1);
  else if (G.mode === 'win') { G.mode = 'title'; newLevel(0, BASE_SEED); }
  else startRun(G.levelIdx);
}

canvas.addEventListener('pointermove', e => { G.mouse.x = e.clientX; G.mouse.y = e.clientY; });
canvas.addEventListener('pointerdown', e => {
  ensureAudio();
  const { x, y } = e;
  if (G.mode === 'title') {
    // Level buttons are laid out in drawTitle; hit-test the same geometry.
    for (let i = 0; i < LEVELS.length; i++) {
      const b = titleButton(i);
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        if (i <= G.unlocked) { G.levelIdx = i; startRun(i); }
        else toast('Finish the garden before this one to unlock it', 2);
        return;
      }
    }
    startRun(G.levelIdx); return;
  }
  if (G.mode === 'win' || G.mode === 'lose') { advance(); return; }
  if (G.mode === 'pause' || G.mode === 'map') { G.mode = 'play'; return; }
  if (G.mode !== 'play') return;
  // Click-to-walk: convert to a maze tile and pathfind there.
  const wx = G.cam.x + (x - W / 2) / TILE, wy = G.cam.y + (y - H / 2) / TILE;
  const tx = clamp(Math.floor(wx), 0, G.maze.W - 1), ty = clamp(Math.floor(wy), 0, G.maze.H - 1);
  if (G.maze.grid[ty * G.maze.W + tx]) { toast('That is hedge — click a stone path', 1.6); return; }
  const sx = Math.floor(G.player.x), sy = Math.floor(G.player.y);
  const { prev } = bfs(G.maze, sx, sy);
  const path = pathTo(G.maze, prev, sx, sy, tx, ty);
  if (path.length > 1) {
    G.clickPath = path.slice(1).map(([px, py]) => ({ x: px + 0.5, y: py + 0.5 }));
    G.clickMark = { x: tx + 0.5, y: ty + 0.5, t: 1.2 };
    G.started = true; sfx.click();
  }
});

// ---------- simulation ----------
function solidAt(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= G.maze.W || ty >= G.maze.H) return true;
  return G.maze.grid[ty * G.maze.W + tx] === 1;
}
function moveCircle(p, dx, dy, r) {
  // Axis-separated circle vs wall tiles: slide along hedges, never clip.
  p.x += dx;
  for (let ty = Math.floor(p.y - r); ty <= Math.floor(p.y + r); ty++)
    for (let tx = Math.floor(p.x - r); tx <= Math.floor(p.x + r); tx++) {
      if (!solidAt(tx, ty)) continue;
      const cx = clamp(p.x, tx, tx + 1), cy = clamp(p.y, ty, ty + 1);
      const ddx = p.x - cx, ddy = p.y - cy, d2 = ddx * ddx + ddy * ddy;
      if (d2 < r * r && d2 > 1e-9) { const d = Math.sqrt(d2); p.x = cx + ddx / d * r; }
      else if (d2 <= 1e-9) p.x = tx - r;
    }
  p.y += dy;
  for (let ty = Math.floor(p.y - r); ty <= Math.floor(p.y + r); ty++)
    for (let tx = Math.floor(p.x - r); tx <= Math.floor(p.x + r); tx++) {
      if (!solidAt(tx, ty)) continue;
      const cx = clamp(p.x, tx, tx + 1), cy = clamp(p.y, ty, ty + 1);
      const ddx = p.x - cx, ddy = p.y - cy, d2 = ddx * ddx + ddy * ddy;
      if (d2 < r * r && d2 > 1e-9) { const d = Math.sqrt(d2); p.y = cy + ddy / d * r; }
      else if (d2 <= 1e-9) p.y = ty - r;
    }
}

function burst(x, y, color, n = 16, speed = 2.2) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, v = speed * (0.3 + Math.random() * 0.9);
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.6, life: 0.7 + Math.random() * 0.6, t: 0, color, r: 2 + Math.random() * 3 });
  }
}
function floater(x, y, text, color = '#ffe9a8') { G.floaters.push({ x, y, text, color, t: 0 }); }

function update(dt) {
  G.tGlobal += dt;
  if (G.msgT > 0) G.msgT -= dt;
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 2.2);
  if (G.flash > 0) G.flash = Math.max(0, G.flash - dt * 1.8);
  for (const f of G.fireflies) { f.p += dt * f.s; f.x += Math.sin(f.p * 1.7) * dt * 0.25; f.y += Math.cos(f.p * 1.3) * dt * 0.2; }
  G.particles = G.particles.filter(p => (p.t += dt) < p.life);
  for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 1.6 * dt; p.vx *= 0.96; }
  G.floaters = G.floaters.filter(f => (f.t += dt) < 1.5);
  for (const f of G.floaters) f.y -= dt * 0.55;
  if (G.clickMark && (G.clickMark.t -= dt) <= 0) G.clickMark = null;
  if (G.mode !== 'play') return;

  const p = G.player;
  let ix = 0, iy = 0;
  if (keysDown.has('a') || keysDown.has('arrowleft')) ix -= 1;
  if (keysDown.has('d') || keysDown.has('arrowright')) ix += 1;
  if (keysDown.has('w') || keysDown.has('arrowup')) iy -= 1;
  if (keysDown.has('s') || keysDown.has('arrowdown')) iy += 1;
  if (ix || iy) { G.clickPath = []; G.started = true; }
  else if (G.clickPath.length) {
    const t = G.clickPath[0], dx = t.x - p.x, dy = t.y - p.y, d = Math.hypot(dx, dy);
    if (d < 0.09) G.clickPath.shift(); else { ix = dx / d; iy = dy / d; }
  }
  const hurry = keysDown.has('shift');
  const speed = hurry ? 5.4 : 3.9;
  const len = Math.hypot(ix, iy) || 1;
  const txv = ix / len * (ix || iy ? speed : 0), tyv = iy / len * (ix || iy ? speed : 0);
  p.vx = lerp(p.vx, txv, 1 - Math.pow(0.0001, dt));
  p.vy = lerp(p.vy, tyv, 1 - Math.pow(0.0001, dt));
  const beforeX = p.x, beforeY = p.y;
  moveCircle(p, p.vx * dt, p.vy * dt, 0.3);
  const moved = Math.hypot(p.x - beforeX, p.y - beforeY);
  if (Math.abs(p.vx) > 0.2) p.face = p.vx > 0 ? 1 : -1;
  if (moved > 0.001) {
    p.walk += dt * (hurry ? 13 : 10);
    if ((p.walk | 0) !== ((p.walk - dt * 10) | 0)) { G.stepAlt = !G.stepAlt; sfx.step(G.stepAlt); }
    if (Math.random() < 0.25) G.particles.push({ x: p.x, y: p.y + 0.32, vx: (Math.random() - 0.5) * 0.4, vy: -0.3, life: 0.5, t: 0, color: 'rgba(255,214,140,0.8)', r: 1.6 });
  }
  const tileX = Math.floor(p.x), tileY = Math.floor(p.y);
  if (tileX !== p.tileX || tileY !== p.tileY) { p.tileX = tileX; p.tileY = tileY; G.moves++; reveal(); }
  if (G.started && !SHOT) G.time += dt; // staged shots keep their storybook clock
  if (!SHOT) { // staged shots frame the whole garden instead
    G.cam.x = lerp(G.cam.x, p.x, 1 - Math.pow(0.001, dt));
    G.cam.y = lerp(G.cam.y, p.y, 1 - Math.pow(0.001, dt));
  }

  // Pickups, thorns, gate.
  for (const k of G.furn.keys) if (!k.taken && Math.hypot(p.x - k.x - 0.5, p.y - k.y - 0.5) < 0.55) {
    k.taken = true; G.keysGot++; sfx.key(G.keysGot);
    burst(k.x + 0.5, k.y + 0.5, '#ffd76a', 22, 2.6);
    floater(k.x + 0.5, k.y, `Brass key ${G.keysGot} of ${G.furn.keys.length}`);
    if (G.keysGot >= G.furn.keys.length) { sfx.unlock(); toast('The Moon Gate is open — follow the golden compass!', 3.2); }
    else toast(`Key found — ${G.furn.keys.length - G.keysGot} to go`, 2.2);
  }
  for (const g of G.furn.gems) if (!g.taken && Math.hypot(p.x - g.x - 0.5, p.y - g.y - 0.5) < 0.5) {
    g.taken = true; G.gemsGot++; G.time = Math.max(0, G.time - 2); sfx.gem();
    burst(g.x + 0.5, g.y + 0.5, `hsl(${g.hue} 90% 70%)`, 14, 2);
    floater(g.x + 0.5, g.y, '−2s gem', `hsl(${g.hue} 95% 78%)`);
  }
  if (G.thornCd > 0) G.thornCd -= dt;
  for (const t of G.furn.thorns) if (tileX === t.x && tileY === t.y && G.thornCd <= 0) {
    G.thornCd = 1.4; G.time += 3; G.shake = 0.55; sfx.thorn();
    burst(p.x, p.y, '#b7e07a', 12, 1.8); floater(p.x, p.y - 0.6, 'Thorns! +3s', '#cdeea0');
    toast('Thorn patch — the clock gains 3 seconds', 1.8);
  }
  const ex = G.furn.exit;
  if (tileX === ex.x && tileY === ex.y) {
    if (G.keysGot >= G.furn.keys.length) return winLevel();
    if (G.thornCd <= 0) { G.thornCd = 1.6; sfx.locked(); toast(`The Moon Gate is sealed — ${G.furn.keys.length - G.keysGot} brass key(s) still hidden`, 2.6); }
  }

  updateWardens(dt);
}

function updateWardens(dt) {
  const p = G.player;
  if (G.warnCd > 0) G.warnCd -= dt;
  for (const w of G.wardens) {
    const distP = Math.hypot(p.x - w.x, p.y - w.y);
    const sees = distP < 5.2;
    w.chase = sees;
    w.repath -= dt;
    if (w.repath <= 0) {
      w.repath = sees ? 0.45 : 2.4;
      let tx, ty;
      if (sees) { tx = Math.floor(p.x); ty = Math.floor(p.y); }
      else {
        // Patrol: wander to a random reachable room.
        for (let tries = 0; tries < 24; tries++) {
          tx = 1 + 2 * ((Math.random() * G.maze.cols) | 0);
          ty = 1 + 2 * ((Math.random() * G.maze.rows) | 0);
          if (Math.abs(tx - w.x) + Math.abs(ty - w.y) > 6) break;
        }
      }
      const { prev } = bfs(G.maze, Math.floor(w.x), Math.floor(w.y));
      w.path = pathTo(G.maze, prev, Math.floor(w.x), Math.floor(w.y), tx, ty).slice(1).map(([x, y]) => ({ x: x + 0.5, y: y + 0.5 }));
    }
    if (w.path.length) {
      const t = w.path[0], dx = t.x - w.x, dy = t.y - w.y, d = Math.hypot(dx, dy);
      const sp = w.speed * (w.chase ? 1.28 : 0.82);
      if (d < 0.08) w.path.shift();
      else moveCircle(w, dx / d * sp * dt, dy / d * sp * dt, 0.3);
    }
    if (sees && distP < 3.4 && G.warnCd <= 0) { G.warnCd = 1.6; sfx.warn(); }
    if (distP < 0.58) return caught(w);
  }
}

function caught(w) {
  G.hearts--; G.shake = 1; G.flash = 1; sfx.caught();
  burst(G.player.x, G.player.y, '#ff8a7a', 26, 3);
  if (G.hearts <= 0) {
    G.mode = 'lose'; G.finalTime = G.time; sfx.lose();
    say('The wardens caught Wren three times. The lantern goes out.');
    return;
  }
  const s = G.furn.start;
  G.player.x = s.x + 0.5; G.player.y = s.y + 0.5; G.player.vx = G.player.vy = 0;
  G.player.tileX = s.x; G.player.tileY = s.y;
  G.clickPath = []; G.time += 5;
  w.path = []; w.repath = 2.5;
  toast(`A warden caught you! Back to the entrance, +5s — ${G.hearts} heart(s) left`, 3);
}

function winLevel() {
  G.mode = 'win'; G.finalTime = G.time;
  const level = LEVELS[G.levelIdx];
  G.stars = G.time <= level.par ? 3 : G.time <= level.par * 1.6 ? 2 : 1;
  const prevBest = G.best[G.levelIdx];
  if (prevBest == null || G.time < prevBest) { G.best[G.levelIdx] = Math.round(G.time * 10) / 10; store.set('best', G.best); }
  if (G.levelIdx + 1 < LEVELS.length && G.unlocked < G.levelIdx + 1) { G.unlocked = G.levelIdx + 1; store.set('unlocked', G.unlocked); }
  sfx.win();
  const ex = G.furn.exit;
  for (let i = 0; i < 3; i++) burst(ex.x + 0.5, ex.y + 0.5, ['#ffd76a', '#9be7ff', '#ffb3d9'][i], 30, 3.4);
  say(`Through the Moon Gate in ${fmtTime(G.time)} with ${G.moves} steps.`);
}

// ---------- rendering ----------
const FONT = '"Avenir Next","Segoe UI",system-ui,sans-serif';
const SERIF = 'Georgia,"Times New Roman",serif';
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function panel(x, y, w, h, fill = 'rgba(16,20,44,0.78)') {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
  rr(x, y, w, h, 14); ctx.fillStyle = fill; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,214,140,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.restore();
}
function text(str, x, y, size, color = '#f4ecd8', align = 'left', weight = 600, font = FONT) {
  ctx.font = `${weight} ${size}px ${font}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}

function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#141b45'); g.addColorStop(0.45, '#2a2a5e'); g.addColorStop(0.78, '#5b3a63'); g.addColorStop(1, '#8a4f5c');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 110; i++) {
    const x = hash2(i, 7) * W, y = hash2(i, 13) * H * 0.55;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(G.tGlobal * 0.8 + i));
    ctx.fillStyle = `rgba(255,244,214,${0.5 * tw})`;
    ctx.fillRect(x, y, hash2(i, 3) > 0.85 ? 2.4 : 1.4, hash2(i, 3) > 0.85 ? 2.4 : 1.4);
  }
  // Moon, top-left, with a soft halo.
  const mx = W - 92, my = 76;
  const halo = ctx.createRadialGradient(mx, my, 8, mx, my, 92);
  halo.addColorStop(0, 'rgba(255,240,200,0.5)'); halo.addColorStop(1, 'rgba(255,240,200,0)');
  ctx.fillStyle = halo; ctx.fillRect(mx - 96, my - 96, 192, 192);
  ctx.fillStyle = '#fdf3d0'; ctx.beginPath(); ctx.arc(mx, my, 27, 0, 6.283); ctx.fill();
  ctx.fillStyle = 'rgba(214,196,150,0.55)';
  for (const [dx, dy, r] of [[-9, -5, 5], [8, 9, 4], [11, -11, 3]]) { ctx.beginPath(); ctx.arc(mx + dx, my + dy, r, 0, 6.283); ctx.fill(); }
}

function worldToScreen(wx, wy) {
  const shX = G.shake ? (Math.random() - 0.5) * 10 * G.shake : 0;
  const shY = G.shake ? (Math.random() - 0.5) * 10 * G.shake : 0;
  return [W / 2 + (wx - G.cam.x) * TILE + shX, H / 2 + (wy - G.cam.y) * TILE + shY];
}

function drawMaze() {
  const { grid, W: mw, H: mh } = G.maze;
  const [ox, oy] = worldToScreen(0, 0);
  // Garden plinth under the whole maze.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 34; ctx.shadowOffsetY = 16;
  rr(ox - 16, oy - 12, mw * TILE + 32, mh * TILE + 36, 22);
  ctx.fillStyle = '#232a4d'; ctx.fill(); ctx.restore();
  rr(ox - 16, oy - 12, mw * TILE + 32, mh * TILE + 36, 22);
  ctx.strokeStyle = 'rgba(255,214,140,0.28)'; ctx.lineWidth = 2; ctx.stroke();

  const x0 = Math.max(0, Math.floor(G.cam.x - W / 2 / TILE - 1)), x1 = Math.min(mw - 1, Math.ceil(G.cam.x + W / 2 / TILE + 1));
  const y0 = Math.max(0, Math.floor(G.cam.y - H / 2 / TILE - 1)), y1 = Math.min(mh - 1, Math.ceil(G.cam.y + H / 2 / TILE + 1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const sx = ox + x * TILE, sy = oy + y * TILE;
    const seen = G.explored[y * mw + x];
    if (!grid[y * mw + x]) {
      // Stone path: alternating slate slabs with moss speckle.
      const alt = (x + y) % 2 === 0;
      ctx.fillStyle = seen ? (alt ? '#4b5178' : '#434a70') : '#262c4e';
      ctx.fillRect(sx, sy, TILE, TILE);
      ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(sx, sy, TILE, 2);
      if (seen) {
        for (let i = 0; i < 3; i++) {
          const hx = hash2(x * 9 + i, y * 7), hy = hash2(x * 5, y * 11 + i);
          ctx.fillStyle = i ? 'rgba(120,190,110,0.28)' : 'rgba(255,225,170,0.16)';
          ctx.beginPath(); ctx.arc(sx + 6 + hx * (TILE - 12), sy + 6 + hy * (TILE - 12), 2.2, 0, 6.283); ctx.fill();
        }
      }
    }
  }
  // Hedge walls drawn after floors, with a lifted top face for depth.
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!grid[y * mw + x]) continue;
    const sx = ox + x * TILE, sy = oy + y * TILE;
    const seen = G.explored[y * mw + x];
    const h = hash2(x, y);
    ctx.fillStyle = seen ? '#173d2b' : '#14203c';
    ctx.fillRect(sx, sy + TILE - 9, TILE, 9); // shadowed trunk line
    const grad = ctx.createLinearGradient(sx, sy - 7, sx, sy + TILE);
    if (seen) { grad.addColorStop(0, h > 0.5 ? '#2f7a4a' : '#2a6e45'); grad.addColorStop(0.55, '#1f5c38'); grad.addColorStop(1, '#17452c'); }
    else { grad.addColorStop(0, '#1d2c52'); grad.addColorStop(1, '#16223f'); }
    rr(sx - 1, sy - 7, TILE + 2, TILE - 1, 11); ctx.fillStyle = grad; ctx.fill();
    if (seen) {
      for (let i = 0; i < 6; i++) {
        const hx = hash2(x * 13 + i, y * 17), hy = hash2(x * 19, y * 23 + i);
        ctx.fillStyle = i % 3 ? 'rgba(140,230,150,0.30)' : 'rgba(255,240,190,0.20)';
        ctx.beginPath(); ctx.arc(sx + 5 + hx * (TILE - 10), sy - 2 + hy * (TILE - 12), 2.6 + hx * 2.4, 0, 6.283); ctx.fill();
      }
      if (h > 0.86) { // the odd dusk rose in the hedge
        ctx.fillStyle = '#ff9ec4';
        for (let i = 0; i < 5; i++) { const a = i / 5 * 6.283; ctx.beginPath(); ctx.arc(sx + TILE / 2 + Math.cos(a) * 4, sy + 12 + Math.sin(a) * 4, 3, 0, 6.283); ctx.fill(); }
        ctx.fillStyle = '#ffe9a8'; ctx.beginPath(); ctx.arc(sx + TILE / 2, sy + 12, 2.4, 0, 6.283); ctx.fill();
      }
    }
  }
  drawGate(ox, oy); drawPickups(ox, oy);
}

function drawGate(ox, oy) {
  const ex = G.furn.exit, open = G.keysGot >= G.furn.keys.length;
  const cx = ox + (ex.x + 0.5) * TILE, cy = oy + (ex.y + 0.5) * TILE;
  const pulse = 0.75 + 0.25 * Math.sin(G.tGlobal * 3.2);
  const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, TILE * 1.7);
  glow.addColorStop(0, open ? `rgba(255,215,106,${0.55 * pulse})` : 'rgba(150,170,255,0.28)');
  glow.addColorStop(1, 'rgba(255,215,106,0)');
  ctx.fillStyle = glow; ctx.fillRect(cx - TILE * 1.7, cy - TILE * 1.7, TILE * 3.4, TILE * 3.4);
  // Twin stone posts and an arch.
  ctx.fillStyle = '#8d93b8';
  rr(cx - 19, cy - 8, 9, 30, 4); ctx.fill(); rr(cx + 10, cy - 8, 9, 30, 4); ctx.fill();
  ctx.strokeStyle = open ? '#ffd76a' : '#aab4e0'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(cx, cy - 6, 17, Math.PI, 0); ctx.stroke();
  ctx.fillStyle = open ? `rgba(255,236,170,${0.85 * pulse})` : 'rgba(120,140,220,0.35)';
  ctx.beginPath(); ctx.arc(cx, cy - 2, 12.5, Math.PI, 0); ctx.lineTo(cx + 12.5, cy + 21); ctx.lineTo(cx - 12.5, cy + 21); ctx.closePath(); ctx.fill();
  if (!open) { // padlock
    ctx.fillStyle = '#ffd76a'; rr(cx - 6, cy + 2, 12, 10, 3); ctx.fill();
    ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(cx, cy + 2, 5, Math.PI, 0); ctx.stroke();
    ctx.fillStyle = '#5a4410'; ctx.beginPath(); ctx.arc(cx, cy + 7, 2, 0, 6.283); ctx.fill();
  }
  // Rising motes and the label that makes the goal unmistakable.
  for (let i = 0; i < 6; i++) {
    const t = (G.tGlobal * 0.35 + i / 6) % 1;
    ctx.fillStyle = `rgba(255,230,160,${0.8 * (1 - t)})`;
    ctx.beginPath(); ctx.arc(cx + Math.sin(i * 2.4 + G.tGlobal) * 13, cy + 18 - t * 44, 2.2, 0, 6.283); ctx.fill();
  }
  ctx.save();
  ctx.font = `700 13px ${FONT}`; const label = open ? '✦ MOON GATE — OPEN ✦' : 'MOON GATE';
  const wdt = ctx.measureText(label).width + 20;
  rr(cx - wdt / 2, cy - TILE - 16, wdt, 22, 11);
  ctx.fillStyle = open ? 'rgba(120,80,10,0.88)' : 'rgba(16,20,44,0.85)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,106,0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
  text(label, cx, cy - TILE - 5, 13, open ? '#ffeec0' : '#cfd8ff', 'center', 700);
  ctx.restore();
}

function drawKeyShape(cx, cy, s, glowColor = 'rgba(255,215,106,0.55)') {
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 26 * s);
  glow.addColorStop(0, glowColor); glow.addColorStop(1, 'rgba(255,215,106,0)');
  ctx.fillStyle = glow; ctx.fillRect(cx - 28 * s, cy - 28 * s, 56 * s, 56 * s);
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 3.4 * s; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(cx - 7 * s, cy - 4 * s, 6 * s, 0, 6.283); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - 2 * s, cy + 1 * s); ctx.lineTo(cx + 12 * s, cy + 12 * s); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx + 7 * s, cy + 7 * s); ctx.lineTo(cx + 12 * s, cy + 3 * s); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx + 11 * s, cy + 11 * s); ctx.lineTo(cx + 16 * s, cy + 7 * s); ctx.stroke();
}

function drawPickups(ox, oy) {
  for (const t of G.furn.thorns) {
    const cx = ox + (t.x + 0.5) * TILE, cy = oy + (t.y + 0.5) * TILE;
    ctx.strokeStyle = '#7fae4e'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const a = hash2(t.x * 31 + i, t.y * 37) * 6.283, r = 7 + hash2(i, t.x + t.y) * 11;
      ctx.beginPath(); ctx.moveTo(cx, cy + 8);
      ctx.quadraticCurveTo(cx + Math.cos(a) * r * 0.6, cy - 6, cx + Math.cos(a) * r, cy + 4 + Math.sin(a) * 8); ctx.stroke();
    }
    ctx.fillStyle = '#d9f2a8';
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(cx - 12 + i * 6, cy - 4 + (i % 2) * 9, 1.8, 0, 6.283); ctx.fill(); }
  }
  for (const g of G.furn.gems) if (!g.taken) {
    const cx = ox + (g.x + 0.5) * TILE, cy = oy + (g.y + 0.5) * TILE + Math.sin(G.tGlobal * 2.6 + g.x) * 3;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.sin(G.tGlobal * 2 + g.y) * 0.25);
    ctx.fillStyle = `hsl(${g.hue} 90% 66%)`;
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(7, -2); ctx.lineTo(0, 11); ctx.lineTo(-7, -2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(4, -2); ctx.lineTo(0, 3); ctx.lineTo(-4, -2); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  for (const k of G.furn.keys) if (!k.taken) {
    const cx = ox + (k.x + 0.5) * TILE, cy = oy + (k.y + 0.5) * TILE + Math.sin(G.tGlobal * 2.2 + k.x * 1.7) * 3.5;
    drawKeyShape(cx, cy, 1);
  }
  if (G.clickMark) {
    const [mx, my] = worldToScreen(G.clickMark.x, G.clickMark.y);
    ctx.strokeStyle = 'rgba(255,233,168,0.9)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(mx, my, 8 + 5 * (1.2 - G.clickMark.t), 0, 6.283); ctx.stroke();
    ctx.beginPath(); ctx.arc(mx, my, 2.6, 0, 6.283); ctx.fillStyle = '#ffe9a8'; ctx.fill();
  }
}

function drawKeeper() {
  const p = G.player;
  const [cx, cy] = worldToScreen(p.x, p.y);
  const bob = Math.abs(Math.sin(p.walk)) * 3;
  // Lantern light pool.
  const light = ctx.createRadialGradient(cx, cy, 10, cx, cy, TILE * 4.4);
  light.addColorStop(0, 'rgba(255,205,110,0.34)'); light.addColorStop(0.55, 'rgba(255,180,90,0.13)'); light.addColorStop(1, 'rgba(255,180,90,0)');
  ctx.fillStyle = light; ctx.fillRect(cx - TILE * 4.4, cy - TILE * 4.4, TILE * 8.8, TILE * 8.8);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 17, 13, 5, 0, 0, 6.283); ctx.fill();
  const swing = Math.sin(p.walk) * 5;
  ctx.strokeStyle = '#2c2f55'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx - 3, cy + 8 - bob); ctx.lineTo(cx - 5 + swing, cy + 17); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx + 3, cy + 8 - bob); ctx.lineTo(cx + 5 - swing, cy + 17); ctx.stroke();
  // Cloak.
  const cloak = ctx.createLinearGradient(cx, cy - 16, cx, cy + 14);
  cloak.addColorStop(0, '#7a4fa3'); cloak.addColorStop(1, '#4b2d73');
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 17 - bob);
  ctx.quadraticCurveTo(cx + 13, cy - 8 - bob, cx + 11, cy + 11 - bob * 0.4);
  ctx.quadraticCurveTo(cx, cy + 15, cx - 11, cy + 11 - bob * 0.4);
  ctx.quadraticCurveTo(cx - 13, cy - 8 - bob, cx, cy - 17 - bob);
  ctx.fill();
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(cx - 9, cy + 9 - bob * 0.4); ctx.quadraticCurveTo(cx, cy + 13, cx + 9, cy + 9 - bob * 0.4); ctx.stroke();
  // Hooded head with a warm face.
  ctx.fillStyle = '#5d3a8a'; ctx.beginPath(); ctx.arc(cx, cy - 14 - bob, 10.5, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#ffd9b0'; ctx.beginPath(); ctx.arc(cx + p.face * 1.5, cy - 12.5 - bob, 7, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#33241a';
  ctx.beginPath(); ctx.arc(cx + p.face * 3.4 - 2.6, cy - 13 - bob, 1.25, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + p.face * 3.4 + 2.6, cy - 13 - bob, 1.25, 0, 6.283); ctx.fill();
  ctx.strokeStyle = '#a05a3a'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(cx + p.face * 3.4, cy - 9.6 - bob, 2.6, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.fillStyle = 'rgba(255,150,140,0.55)';
  ctx.beginPath(); ctx.arc(cx - 4.6, cy - 9.8 - bob, 2, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + 5.4, cy - 9.8 - bob, 2, 0, 6.283); ctx.fill();
  // Arm + swinging lantern.
  const lx = cx + p.face * 15, ly = cy + 1 - bob + Math.sin(G.tGlobal * 3.1) * 2;
  ctx.strokeStyle = '#6b4396'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(cx + p.face * 6, cy - 4 - bob); ctx.lineTo(lx, ly - 7); ctx.stroke();
  const lg = ctx.createRadialGradient(lx, ly, 2, lx, ly, 30);
  lg.addColorStop(0, 'rgba(255,230,160,0.95)'); lg.addColorStop(1, 'rgba(255,190,90,0)');
  ctx.fillStyle = lg; ctx.fillRect(lx - 30, ly - 30, 60, 60);
  ctx.fillStyle = '#3a2c14'; rr(lx - 6, ly - 8, 12, 16, 3); ctx.fill();
  ctx.fillStyle = '#ffe9a8'; rr(lx - 4, ly - 5, 8, 10, 2); ctx.fill();
  ctx.fillStyle = '#fff8dd'; ctx.beginPath(); ctx.arc(lx, ly, 2.6 + Math.sin(G.tGlobal * 9) * 0.5, 0, 6.283); ctx.fill();
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(lx, ly - 8, 4.5, Math.PI, 0); ctx.stroke();
}

function drawWarden(w) {
  const [cx, cy] = worldToScreen(w.x, w.y);
  const hover = Math.sin(G.tGlobal * 2.4 + w.phase) * 3;
  const eye = w.chase ? '#ff6b5e' : '#ffb35e';
  const aura = ctx.createRadialGradient(cx, cy, 4, cx, cy, 52);
  aura.addColorStop(0, w.chase ? 'rgba(255,90,70,0.30)' : 'rgba(255,170,90,0.18)');
  aura.addColorStop(1, 'rgba(255,120,70,0)');
  ctx.fillStyle = aura; ctx.fillRect(cx - 52, cy - 52, 104, 104);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 18, 12, 4.6, 0, 0, 6.283); ctx.fill();
  // Tattered cloak body.
  const g = ctx.createLinearGradient(cx, cy - 20, cx, cy + 16);
  g.addColorStop(0, '#232946'); g.addColorStop(1, '#10142c');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(cx, cy - 21 + hover);
  ctx.quadraticCurveTo(cx + 14, cy - 10 + hover, cx + 12, cy + 12 + hover);
  for (let i = 0; i < 4; i++) ctx.lineTo(cx + 8 - i * 5.4, cy + 8 + hover + (i % 2) * 6);
  ctx.quadraticCurveTo(cx - 14, cy - 10 + hover, cx, cy - 21 + hover);
  ctx.fill();
  ctx.strokeStyle = 'rgba(150,170,255,0.4)'; ctx.lineWidth = 1.4; ctx.stroke();
  // Pale mask + glowing eyes.
  ctx.fillStyle = '#e8e4d4'; ctx.beginPath(); ctx.ellipse(cx, cy - 11 + hover, 8, 10, 0, 0, 6.283); ctx.fill();
  ctx.fillStyle = eye;
  ctx.shadowColor = eye; ctx.shadowBlur = 9;
  ctx.beginPath(); ctx.arc(cx - 3.4, cy - 12 + hover, 1.9, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + 3.4, cy - 12 + hover, 1.9, 0, 6.283); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#4a4560'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(cx, cy - 4.5 + hover, 3, 1.15 * Math.PI, 1.85 * Math.PI); ctx.stroke();
  // Patrol lantern on a crook.
  const lx = cx + 15, ly = cy - 2 + hover;
  ctx.strokeStyle = '#4a3a22'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx + 9, cy + 10 + hover); ctx.lineTo(lx, ly - 12); ctx.stroke();
  ctx.fillStyle = w.chase ? '#ff8a70' : '#ffc98a'; rr(lx - 4.5, ly - 12, 9, 12, 2.5); ctx.fill();
  ctx.fillStyle = '#fff3d0'; ctx.beginPath(); ctx.arc(lx, ly - 6, 2.2, 0, 6.283); ctx.fill();
  if (w.chase) text('!', cx, cy - 32 + hover, 20, '#ff8a70', 'center', 800);
}

function drawDarkness() {
  // Fog of war: unexplored garden falls to deep dusk; explored ground stays
  // readable but dimmer than the lantern's pool. Skipped on the title screen.
  if (G.mode === 'title') return;
  const [px, py] = worldToScreen(G.player.x, G.player.y);
  const g = ctx.createRadialGradient(px, py, TILE * 3.4, px, py, TILE * 8.6);
  g.addColorStop(0, 'rgba(8,10,30,0)');
  g.addColorStop(0.62, 'rgba(8,10,30,0.34)');
  g.addColorStop(1, 'rgba(6,8,26,0.66)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

function drawParticles() {
  for (const f of G.fireflies) {
    const [x, y] = worldToScreen(f.x + Math.sin(f.p) * 0.4, f.y + Math.cos(f.p * 0.8) * 0.3);
    if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
    const a = 0.25 + 0.75 * Math.abs(Math.sin(f.p * 1.9));
    ctx.fillStyle = `rgba(255,240,170,${0.85 * a})`;
    ctx.shadowColor = '#ffe9a8'; ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.arc(x, y, 2, 0, 6.283); ctx.fill(); ctx.shadowBlur = 0;
  }
  for (const p of G.particles) {
    const [x, y] = worldToScreen(p.x, p.y);
    ctx.globalAlpha = clamp(1 - p.t / p.life, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(x, y, p.r, 0, 6.283); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of G.floaters) {
    const [x, y] = worldToScreen(f.x, f.y);
    ctx.globalAlpha = clamp(1.4 - f.t, 0, 1);
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.8)'; ctx.shadowBlur = 6;
    text(f.text, x, y, 16, f.color, 'center', 800); ctx.restore();
  }
  ctx.globalAlpha = 1;
}

// The parchment map: only explored tiles are inked, so it visibly fills as
// you walk. Used small in the HUD corner and large on the M screen.
function drawMap(x, y, w, h, big = false) {
  const { grid, W: mw, H: mh } = G.maze;
  panel(x, y, w, h, 'rgba(30,26,18,0.88)');
  const pad = big ? 18 : 10, headH = big ? 40 : 26;
  const cw = (w - pad * 2) / mw, ch = (h - headH - pad) / mh;
  const cell = Math.min(cw, ch);
  const ox = x + (w - cell * mw) / 2, oy = y + headH + (h - headH - pad - cell * mh) / 2;
  // Parchment.
  rr(ox - 5, oy - 5, cell * mw + 10, cell * mh + 10, 8);
  const pg = ctx.createLinearGradient(ox, oy, ox, oy + cell * mh);
  pg.addColorStop(0, '#e9d9ae'); pg.addColorStop(1, '#d9c48f');
  ctx.fillStyle = pg; ctx.fill();
  for (let ty = 0; ty < mh; ty++) for (let tx = 0; tx < mw; tx++) {
    if (!G.explored[ty * mw + tx]) continue;
    ctx.fillStyle = grid[ty * mw + tx] ? '#3d5c3a' : '#f2e4ba';
    ctx.fillRect(ox + tx * cell, oy + ty * cell, Math.ceil(cell), Math.ceil(cell));
  }
  const dot = (wx, wy, color, r) => {
    ctx.fillStyle = color; ctx.strokeStyle = 'rgba(60,40,10,0.8)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(ox + wx * cell, oy + wy * cell, r, 0, 6.283); ctx.fill(); ctx.stroke();
  };
  const ex = G.furn.exit;
  if (G.explored[ex.y * mw + ex.x] || G.keysGot >= G.furn.keys.length) {
    dot(ex.x + 0.5, ex.y + 0.5, '#ffb52e', big ? 8 : 5.5);
    text('★', ox + (ex.x + 0.5) * cell, oy + (ex.y + 0.5) * cell + 0.5, big ? 13 : 9, '#6a4400', 'center', 800);
  }
  for (const k of G.furn.keys) if (!k.taken && G.explored[k.y * mw + k.x]) dot(k.x + 0.5, k.y + 0.5, '#e8a81c', big ? 5.5 : 3.8);
  for (const wd of G.wardens) if (G.explored[Math.floor(wd.y) * mw + Math.floor(wd.x)]) dot(wd.x, wd.y, '#d64541', big ? 5.5 : 3.8);
  // Wren, with a soft halo so the eye lands here first.
  const px = ox + G.player.x * cell, py = oy + G.player.y * cell;
  ctx.fillStyle = 'rgba(122,79,163,0.35)';
  ctx.beginPath(); ctx.arc(px, py, (big ? 13 : 9) + Math.sin(G.tGlobal * 4) * 2, 0, 6.283); ctx.fill();
  dot(G.player.x, G.player.y, '#7a4fa3', big ? 7 : 5);
  text('MAP — fills as you explore', x + w / 2, y + (big ? 22 : 15), big ? 17 : 12.5, '#ffe9a8', 'center', 800);
  if (big) {
    const ly = y + h - 24;
    text(`Explored ${exploredPct()}%    ● you    ★ Moon Gate    ● brass key    ● warden`, x + w / 2, ly, 15, '#5a4a22', 'center', 700);
  } else {
    text(`${exploredPct()}% explored`, x + w / 2, y + h - 11, 11.5, '#cbbd92', 'center', 600);
  }
}

function drawCompass(cx, cy) {
  // Golden needle: to the nearest remaining key, or the gate once unlocked.
  const open = G.keysGot >= G.furn.keys.length;
  let target = open ? { x: G.furn.exit.x + 0.5, y: G.furn.exit.y + 0.5 } : null;
  if (!target) {
    let bd = 1e9;
    for (const k of G.furn.keys) if (!k.taken) {
      const d = Math.hypot(k.x + 0.5 - G.player.x, k.y + 0.5 - G.player.y);
      if (d < bd) { bd = d; target = { x: k.x + 0.5, y: k.y + 0.5 }; }
    }
  }
  if (!target) return;
  const ang = Math.atan2(target.y - G.player.y, target.x - G.player.x);
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(16,20,44,0.8)'; ctx.beginPath(); ctx.arc(0, 0, 21, 0, 6.283); ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,140,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.rotate(ang);
  ctx.fillStyle = open ? '#ffd76a' : '#e8b64c';
  ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-4, -6); ctx.lineTo(-1, 0); ctx.lineTo(-4, 6); ctx.closePath(); ctx.fill();
  ctx.restore();
  text(open ? 'GATE' : 'KEY', cx, cy + 31, 10, '#ffe9a8', 'center', 800);
}

function drawHUD() {
  const level = LEVELS[G.levelIdx];
  // Left cluster: garden, timer, steps — the timed & counted run.
  panel(16, 16, 352, 104);
  text(`✦ ${level.name}  ·  Garden ${G.levelIdx + 1}/${LEVELS.length}`, 34, 40, 16.5, '#ffe9a8', 'left', 800);
  text(`⏱ ${fmtTime(G.time)}`, 34, 74, 30, '#ffffff', 'left', 800);
  const par = level.par;
  text(`par ${fmtTime(par)}`, 168, 80, 13, G.time <= par ? '#a8e6a1' : '#ffb3a0', 'left', 600);
  text(`👣 ${G.moves} steps`, 238, 74, 17, '#dfe6ff', 'left', 700);
  const best = G.best[G.levelIdx];
  text(best != null ? `best ${fmtTime(best)}` : 'no best yet — set one!', 34, 102, 12.5, '#aab4e0', 'left', 600);
  // Hearts.
  for (let i = 0; i < 3; i++) {
    const hx = 288 + i * 26, hy = 100;
    ctx.fillStyle = i < G.hearts ? '#ff7a8a' : 'rgba(255,255,255,0.18)';
    ctx.save(); ctx.translate(hx, hy); ctx.scale(1, 1);
    ctx.beginPath(); ctx.moveTo(0, 6);
    ctx.bezierCurveTo(-11, -3, -6, -11, 0, -5);
    ctx.bezierCurveTo(6, -11, 11, -3, 0, 6); ctx.fill(); ctx.restore();
  }
  // Keys + gems row, top centre.
  const kw = 92 + G.furn.keys.length * 34;
  panel(W / 2 - kw / 2, 16, kw, 52);
  text('KEYS', W / 2 - kw / 2 + 16, 42, 13, '#aab4e0', 'left', 800);
  G.furn.keys.forEach((k, i) => {
    const cx = W / 2 - kw / 2 + 66 + i * 34;
    ctx.globalAlpha = k.taken ? 1 : 0.28;
    drawKeyShape(cx, 40, 0.85, k.taken ? 'rgba(255,215,106,0.5)' : 'rgba(255,215,106,0)');
    ctx.globalAlpha = 1;
  });
  text(`◆ ${G.gemsGot}`, W / 2 + kw / 2 - 30, 42, 16, '#9be7ff', 'center', 800);
  drawCompass(W / 2 - kw / 2 - 44, 42);
  // Minimap, top right.
  const mwpx = Math.min(252, W * 0.24);
  drawMap(W - mwpx - 16, 16, mwpx, mwpx * 0.78 + 34);
  // Bottom help strip + toast.
  panel(16, H - 46, 560, 34, 'rgba(16,20,44,0.66)');
  text('WASD / arrows move · Shift hurry · Click a path to walk there · M map · P pause · R restart · N sound', 30, H - 29, 13, '#cfd8ff', 'left', 600);
  if (G.msgT > 0 && G.mode === 'play') {
    ctx.save(); ctx.globalAlpha = clamp(G.msgT, 0, 1);
    ctx.font = `700 17px ${FONT}`;
    const wdt = ctx.measureText(G.msg).width + 44;
    panel(W / 2 - wdt / 2, H - 104, wdt, 42, 'rgba(46,32,10,0.88)');
    text(G.msg, W / 2, H - 83, 17, '#ffeec0', 'center', 700);
    ctx.restore();
  }
  if (G.flash > 0) { ctx.fillStyle = `rgba(255,70,50,${0.28 * G.flash})`; ctx.fillRect(0, 0, W, H); }
}

function titleButton(i) {
  const bw = 196, gap = 16, total = LEVELS.length * bw + (LEVELS.length - 1) * gap;
  return { x: W / 2 - total / 2 + i * (bw + gap), y: H - 168, w: bw, h: 92 };
}

function drawTitle() {
  ctx.fillStyle = 'rgba(10,12,34,0.42)'; ctx.fillRect(0, 0, W, H);
  const cy = Math.min(212, H * 0.27);
  ctx.save(); ctx.shadowColor = 'rgba(255,190,90,0.65)'; ctx.shadowBlur = 34;
  text('LANTERNWICK', W / 2, cy - 52, 74, '#fff3d0', 'center', 800, SERIF);
  text('L A B Y R I N T H', W / 2, cy + 8, 40, '#ffd76a', 'center', 700, SERIF);
  ctx.restore();
  text('Guide Wren and her lantern through the dusk hedges. Gather the brass keys,', W / 2, cy + 52, 18.5, '#eef1ff', 'center', 600);
  text('outwit the wardens, and slip through the Moon Gate — timed, and every step counted.', W / 2, cy + 78, 18.5, '#eef1ff', 'center', 600);
  // Legend chips.
  const chips = [['🔑', 'brass keys open the gate'], ['★', 'Moon Gate = the way out'], ['🗺', 'map fills as you explore'], ['⏱', 'beat par for 3 stars']];
  let cx = W / 2 - 430;
  for (const [icon, label] of chips) {
    ctx.font = `600 14.5px ${FONT}`;
    const wdt = ctx.measureText(label).width + 52;
    panel(cx, cy + 104, wdt, 36, 'rgba(16,20,44,0.78)');
    text(icon, cx + 20, cy + 123, 16, '#ffe9a8', 'center', 700);
    text(label, cx + 38, cy + 123, 14.5, '#dfe6ff', 'left', 600);
    cx += wdt + 12;
  }
  LEVELS.forEach((level, i) => {
    const b = titleButton(i), locked = i > G.unlocked, sel = i === G.levelIdx;
    panel(b.x, b.y, b.w, b.h, sel ? 'rgba(74,52,16,0.92)' : 'rgba(16,20,44,0.85)');
    if (sel) { rr(b.x, b.y, b.w, b.h, 14); ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2.4; ctx.stroke(); }
    text(locked ? '🔒' : `Garden ${i + 1}`, b.x + b.w / 2, b.y + 24, 14, locked ? '#8a93b8' : '#aab4e0', 'center', 800);
    text(level.name, b.x + b.w / 2, b.y + 48, 16.5, locked ? '#8a93b8' : '#fff3d0', 'center', 700, SERIF);
    const best = G.best[i];
    text(locked ? 'finish the garden before' : `${level.keys} keys · ${level.wardens} wardens · par ${fmtTime(level.par)}${best != null ? ` · best ${fmtTime(best)}` : ''}`,
      b.x + b.w / 2, b.y + 72, 12, '#aab4e0', 'center', 600);
  });
  const pulse = 0.75 + 0.25 * Math.sin(G.tGlobal * 3.4);
  ctx.save(); ctx.globalAlpha = pulse;
  text('▶  Click a garden — or press Enter — to light the lantern', W / 2, H - 48, 19, '#ffe9a8', 'center', 800);
  ctx.restore();
  text('WASD / arrows · Shift hurry · Click a path to walk there · M map · P pause · R restart · N sound', W / 2, H - 20, 13.5, '#aab4e0', 'center', 600);
}

function drawCenterCard(title, titleColor, lines, footer) {
  ctx.fillStyle = 'rgba(8,10,30,0.55)'; ctx.fillRect(0, 0, W, H);
  const w = 560, h = 150 + lines.length * 40 + 64;
  const x = W / 2 - w / 2, y = H / 2 - h / 2;
  panel(x, y, w, h, 'rgba(18,22,50,0.94)');
  rr(x, y, w, h, 14); ctx.strokeStyle = 'rgba(255,215,106,0.65)'; ctx.lineWidth = 2; ctx.stroke();
  text(title, W / 2, y + 58, 40, titleColor, 'center', 800, SERIF);
  lines.forEach(([label, value], i) => {
    const ly = y + 118 + i * 40;
    text(label, x + 70, ly, 18, '#aab4e0', 'left', 600);
    text(value, x + w - 70, ly, 20, '#ffffff', 'right', 800);
  });
  const pulse = 0.75 + 0.25 * Math.sin(G.tGlobal * 3.4);
  ctx.save(); ctx.globalAlpha = pulse;
  text(footer, W / 2, y + h - 34, 17, '#ffe9a8', 'center', 800);
  ctx.restore();
}

function drawWin() {
  const level = LEVELS[G.levelIdx];
  const stars = '★'.repeat(G.stars) + '☆'.repeat(3 - G.stars);
  drawCenterCard('Through the Moon Gate!', '#ffd76a', [
    ['Stars', stars],
    ['Time', `${fmtTime(G.finalTime)}  (par ${fmtTime(level.par)})`],
    ['Steps counted', `${G.moves}`],
    ['Gems gathered', `◆ ${G.gemsGot}`],
    ['Garden explored', `${exploredPct()}%`],
    ['Best time here', fmtTime(G.best[G.levelIdx] ?? G.finalTime)],
  ], G.levelIdx < LEVELS.length - 1 ? '▶ Click or press Enter for the next garden' : '▶ Click or press Enter — you lit every garden!');
}
function drawLose() {
  drawCenterCard('The Lantern Goes Out…', '#ff9a8a', [
    ['Time survived', fmtTime(G.finalTime)],
    ['Steps counted', `${G.moves}`],
    ['Keys found', `${G.keysGot} of ${G.furn.keys.length}`],
    ['Garden explored', `${exploredPct()}%`],
  ], '▶ Click or press Enter to try this garden again');
}
function drawPause() {
  drawCenterCard('Paused', '#fff3d0', [
    ['Garden', LEVELS[G.levelIdx].name],
    ['Time', fmtTime(G.time)],
    ['Steps', `${G.moves}`],
    ['Keys', `${G.keysGot} of ${G.furn.keys.length}`],
  ], 'P / Esc / click to keep walking · R restart · M map');
}

function render() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawSky();
  drawMaze();
  for (const w of G.wardens) drawWarden(w);
  drawKeeper();
  drawDarkness();
  drawParticles();
  if (G.mode === 'title') drawTitle();
  else {
    drawHUD();
    if (G.mode === 'map') {
      ctx.fillStyle = 'rgba(8,10,30,0.62)'; ctx.fillRect(0, 0, W, H);
      const mw = Math.min(860, W - 120), mh = Math.min(560, H - 150);
      drawMap(W / 2 - mw / 2, H / 2 - mh / 2, mw, mh, true);
      text('M / Esc / click to return to the maze', W / 2, H / 2 + mh / 2 + 28, 15, '#cfd8ff', 'center', 700);
    }
    if (G.mode === 'win') drawWin();
    if (G.mode === 'lose') drawLose();
    if (G.mode === 'pause') drawPause();
  }
  // Gentle vignette to seat the scene.
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
  vg.addColorStop(0, 'rgba(5,6,20,0)'); vg.addColorStop(1, 'rgba(5,6,20,0.42)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
}

// ---------- staged screenshot scenes (?shot=start|play|map|end&seed=N) ----------
function stageShot() {
  newLevel(0, BASE_SEED);
  if (SHOT === 'start') { G.mode = 'title'; G.cam.x = G.maze.W / 2; G.cam.y = G.maze.H / 2 + 1.2; revealAll(0.85); return; }
  // Walk Wren along the real solution path so the explored map, timer and
  // step counter all tell a true mid-run story.
  const walkTo = (tx, ty) => {
    const sx = Math.floor(G.player.x), sy = Math.floor(G.player.y);
    const { prev } = bfs(G.maze, sx, sy);
    const path = pathTo(G.maze, prev, sx, sy, tx, ty);
    for (const [x, y] of path) {
      G.player.x = x + 0.5; G.player.y = y + 0.5; G.player.tileX = x; G.player.tileY = y;
      G.moves++; reveal();
    }
    return path.length;
  };
  const keys = [...G.furn.keys].sort((a, b) => (a.x + a.y) - (b.x + b.y));
  walkTo(keys[0].x, keys[0].y); keys[0].taken = true; G.keysGot = 1;
  walkTo(keys[1].x, keys[1].y); keys[1].taken = true; G.keysGot = 2;
  // A few gems collected along the way, wardens mid-patrol nearby.
  G.furn.gems.slice(0, 3).forEach(g => { g.taken = true; }); G.gemsGot = 3;
  G.wardens[0].x = G.player.x + 3.2; G.wardens[0].y = G.player.y - 2.1;
  if (solidAt(Math.floor(G.wardens[0].x), Math.floor(G.wardens[0].y))) { G.wardens[0].x = G.player.x - 3; G.wardens[0].y = G.player.y + 2; }
  G.wardens[0].chase = true;
  G.started = true; G.time = 47.3; G.hearts = 3;
  // Frame most of the garden: bias the camera from Wren toward the centre.
  G.cam.x = lerp(G.player.x, G.maze.W / 2, 0.52);
  G.cam.y = lerp(G.player.y, G.maze.H / 2, 0.52);
  burst(G.player.x, G.player.y, '#ffd76a', 18, 2);
  floater(G.player.x, G.player.y - 1, 'Brass key 2 of 3');
  toast('Key found — 1 to go. A warden is near!', 99);
  if (SHOT === 'map') { G.mode = 'map'; return; }
  if (SHOT === 'end') {
    walkTo(keys[2].x, keys[2].y); keys[2].taken = true; G.keysGot = 3;
    walkTo(G.furn.exit.x, G.furn.exit.y);
    G.time = 63.8; G.gemsGot = 5; G.cam.x = G.maze.W / 2; G.cam.y = G.maze.H / 2;
    G.msgT = 0;
    for (let y = 0; y < G.maze.H; y++) for (let x = 0; x < G.maze.W; x++)
      if (hash2(x * 7, y * 3) < 0.08 && Math.hypot(x - G.player.x, y - G.player.y) > 3) G.explored[y * G.maze.W + x] = 0;
    G.mode = 'win'; G.finalTime = G.time; G.stars = 3;
    G.best[0] = 63.8;
    return;
  }
  G.mode = 'play'; // 'play' and the cover shot
}
function revealAll(frac) {
  // Reveal a deterministic scatter for title/end backdrops.
  for (let y = 0; y < G.maze.H; y++) for (let x = 0; x < G.maze.W; x++)
    if (hash2(x * 3, y * 5) < frac) G.explored[y * G.maze.W + x] = 1;
}

if (SHOT) stageShot();
else { newLevel(0, BASE_SEED); G.mode = 'title'; G.cam.x = G.maze.W / 2; G.cam.y = G.maze.H / 2 + 1.2; revealAll(0.85); }

let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05); last = now;
  update(dt); render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
