// Lanternwick Labyrinth — seeded maze generation, pathfinding and placement.
// A maze is a tile grid: 1 = hedge wall, 0 = stone path. Odd coordinates are
// rooms, even coordinates the walls between them, carved by a recursive
// backtracker and then "braided" (a few dead ends opened) so chases with the
// wardens have escape loops instead of single-file traps.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const LEVELS = [
  { name: 'The Dusk Garden', cols: 15, rows: 11, keys: 3, wardens: 2, par: 75 },
  { name: 'Firefly Hollow', cols: 19, rows: 13, keys: 3, wardens: 3, par: 110 },
  { name: 'The Moonlit Deep', cols: 23, rows: 15, keys: 4, wardens: 4, par: 150 },
  { name: 'Thornwick Crown', cols: 27, rows: 17, keys: 4, wardens: 5, par: 200 },
];

export function generateMaze(cols, rows, rng) {
  const W = cols * 2 + 1, H = rows * 2 + 1;
  const grid = new Uint8Array(W * H).fill(1);
  const at = (x, y) => y * W + x;
  const seen = new Uint8Array(cols * rows);
  const stack = [[0, 0]];
  seen[0] = 1; grid[at(1, 1)] = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const options = dirs.filter(([dx, dy]) => {
      const nx = cx + dx, ny = cy + dy;
      return nx >= 0 && ny >= 0 && nx < cols && ny < rows && !seen[ny * cols + nx];
    });
    if (!options.length) { stack.pop(); continue; }
    const [dx, dy] = options[(rng() * options.length) | 0];
    const nx = cx + dx, ny = cy + dy;
    grid[at(cx * 2 + 1 + dx, cy * 2 + 1 + dy)] = 0; // knock the wall between
    grid[at(nx * 2 + 1, ny * 2 + 1)] = 0;
    seen[ny * cols + nx] = 1;
    stack.push([nx, ny]);
  }
  // Braid: open ~14% of interior walls that join two paths, making loops.
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (!grid[at(x, y)]) continue;
    const horiz = !grid[at(x - 1, y)] && !grid[at(x + 1, y)] && grid[at(x, y - 1)] && grid[at(x, y + 1)];
    const vert = !grid[at(x, y - 1)] && !grid[at(x, y + 1)] && grid[at(x - 1, y)] && grid[at(x + 1, y)];
    if ((horiz || vert) && rng() < 0.14) grid[at(x, y)] = 0;
  }
  return { grid, W, H, cols, rows };
}

// Breadth-first distances / parent map over path tiles from (sx, sy).
export function bfs(maze, sx, sy) {
  const { grid, W, H } = maze;
  const dist = new Int32Array(W * H).fill(-1);
  const prev = new Int32Array(W * H).fill(-1);
  const q = [sy * W + sx]; dist[sy * W + sx] = 0;
  for (let head = 0; head < q.length; head++) {
    const cur = q[head], cx = cur % W, cy = (cur / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (grid[ni] || dist[ni] >= 0) continue;
      dist[ni] = dist[cur] + 1; prev[ni] = cur; q.push(ni);
    }
  }
  return { dist, prev };
}

export function pathTo(maze, prev, sx, sy, tx, ty) {
  const { W } = maze;
  const out = []; let cur = ty * W + tx;
  if (prev[cur] < 0 && cur !== sy * W + sx) return out;
  while (cur >= 0) { out.push([cur % W, (cur / W) | 0]); if (cur === sy * W + sx) break; cur = prev[cur]; }
  return out.reverse();
}

// Place the exit at the farthest room from the start, keys at far, spread-out
// rooms, gems on random paths, thorn patches away from the start, and warden
// posts in distant corners. Everything is seeded, so a seed is a level.
export function furnish(maze, level, rng) {
  const { W, H, grid } = maze;
  const start = { x: 1, y: 1 };
  const { dist } = bfs(maze, start.x, start.y);
  let exit = { x: W - 2, y: H - 2 }, best = -1;
  for (let y = 1; y < H; y += 2) for (let x = 1; x < W; x += 2) {
    const d = dist[y * W + x];
    if (d > best) { best = d; exit = { x, y }; }
  }
  const rooms = [];
  for (let y = 1; y < H; y += 2) for (let x = 1; x < W; x += 2) {
    if ((x !== start.x || y !== start.y) && (x !== exit.x || y !== exit.y)) rooms.push({ x, y, d: dist[y * W + x] });
  }
  rooms.sort((a, b) => b.d - a.d);
  const keys = [];
  for (const r of rooms) {
    if (keys.length >= level.keys) break;
    if (r.d < best * 0.35) continue;
    if (keys.every(k => Math.abs(k.x - r.x) + Math.abs(k.y - r.y) >= 8)) keys.push({ x: r.x, y: r.y, taken: false });
  }
  while (keys.length < level.keys && rooms.length) {
    const r = rooms[(rng() * rooms.length) | 0];
    if (!keys.some(k => k.x === r.x && k.y === r.y)) keys.push({ x: r.x, y: r.y, taken: false });
  }
  const paths = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (!grid[y * W + x] && dist[y * W + x] > 6) paths.push({ x, y, d: dist[y * W + x] });
  }
  const pick = (n, minGap) => {
    const out = [];
    for (let tries = 0; tries < 400 && out.length < n; tries++) {
      const p = paths[(rng() * paths.length) | 0];
      if (!p) break;
      if ((p.x === exit.x && p.y === exit.y) || keys.some(k => k.x === p.x && k.y === p.y)) continue;
      if (out.every(o => Math.abs(o.x - p.x) + Math.abs(o.y - p.y) >= minGap)) out.push({ x: p.x, y: p.y });
    }
    return out;
  };
  const gems = pick(10, 5).map(g => ({ ...g, taken: false, hue: [46, 190, 320, 130][(rng() * 4) | 0] }));
  const thorns = pick(7, 6);
  const far = rooms.filter(r => r.d > best * 0.55);
  const wardens = [];
  for (let i = 0; i < level.wardens && far.length; i++) {
    const r = far[(rng() * far.length) | 0];
    wardens.push({ x: r.x, y: r.y });
  }
  return { start, exit, exitDist: best, keys, gems, thorns, wardens };
}
