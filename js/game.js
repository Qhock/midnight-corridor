(() => {
'use strict';

/* ================= 常量 ================= */
const TILE = 48;
const FLASH_RANGE = 430;
const FLASH_HALF = 0.46;
const AMBIENT_RANGE = 105;
const PLAYER_R = 13;
const MONSTER_R = 16;
const WALK_SPEED = 112;
const RUN_SPEED = 196;
const TOTAL_NOTES = 6;

const NOTES = [
  '「10月3日」\n搬进这栋老宅的第一晚，墙里传来指甲刮擦木板的声音。\n房东说，那只是老鼠。',
  '「10月9日」\n它不喜欢光。\n我举起手电照向它的时候，它会变得很慢、很慢……\n可是电池总是不够用。',
  '「10月14日」\n有人把配电箱里的保险丝拆走了，藏进了不同的房间。\n没有电，大门的电磁锁就打不开。\n我找到了一根。还差两根。',
  '「10月20日」\n心跳越来越快的时候，就躲进衣柜。\n但千万、千万别让它看见你躲进去。',
  '「10月27日」\n我数过了。它平时走得很慢，追人的时候却很快——\n只比我全力奔跑慢一点点。\n而且，它从来不会累。',
  '「？？？」\n别跑得太大声。它听得见。\n它一直都听得见。\n\n……你确定，你身后什么都没有吗？'
];

/* ================= 工具 ================= */
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[(Math.random() * arr.length) | 0];
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };
const turnTo = (a, target, maxStep) => { const d = angDiff(target, a); return a + clamp(d, -maxStep, maxStep); };
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const fmtTime = s => `${Math.floor(s / 60)} 分 ${String(Math.floor(s % 60)).padStart(2, '0')} 秒`;

/* ================= DOM ================= */
const $ = id => document.getElementById(id);
const canvas = $('game'), ctx = canvas.getContext('2d');
const dark = document.createElement('canvas'), dctx = dark.getContext('2d');
const ui = {
  hud: $('hud'), battery: $('battery-fill'), stamina: $('stamina-fill'),
  fuse: $('fuse-count'), objFuse: $('obj-fuse'), notes: $('note-count'),
  hint: $('hint'), subtitle: $('subtitle'), menu: $('menu'),
  noteOv: $('note-overlay'), noteText: $('note-text'), pause: $('pause'),
  end: $('end'), endTitle: $('end-title'), endText: $('end-text')
};

let W = 0, H = 0, DPR = 1, zoom = 1;
let vignette = null, grainPatterns = [];

/* ================= 地图 ================= */
const MH = MAP_SRC.length, MW = Math.max(...MAP_SRC.map(r => r.length));
let grid, floorTiles, items, closets, exitTile, decals, playerStart, monsterStart, mapCanvas;

function parseMap() {
  grid = []; floorTiles = []; items = []; closets = []; decals = [];
  for (let y = 0; y < MH; y++) {
    const src = MAP_SRC[y].padEnd(MW, '#'), row = [];
    for (let x = 0; x < MW; x++) {
      let c = src[x];
      if ((x === 0 || y === 0 || x === MW - 1 || y === MH - 1) && c !== 'X') c = '#';
      const cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2;
      switch (c) {
        case 'P': playerStart = { x: cx, y: cy }; c = '.'; break;
        case 'M': monsterStart = { x: cx, y: cy }; c = '.'; break;
        case 'F': items.push({ type: 'fuse', x: cx, y: cy }); c = '.'; break;
        case 'B': items.push({ type: 'battery', x: cx, y: cy }); c = '.'; break;
        case 'N': items.push({ type: 'note', x: cx, y: cy }); c = '.'; break;
        case 'b': decals.push({ x: cx, y: cy }); c = '.'; break;
        case 'C': closets.push({ tx: x, ty: y, x: cx, y: cy }); break;
        case 'X': exitTile = { tx: x, ty: y, x: cx, y: cy }; break;
      }
      row.push(c);
      if (c === '.') floorTiles.push({ x, y });
    }
    grid.push(row);
  }
}
const tileAt = (tx, ty) => (tx < 0 || ty < 0 || tx >= MW || ty >= MH) ? '#' : grid[ty][tx];
const isSolid = (tx, ty) => { const c = tileAt(tx, ty); return c === '#' || c === 'C' || c === 'o' || c === 'X'; };
const blocksLight = (tx, ty) => { const c = tileAt(tx, ty); return c === '#' || c === 'X' || c === 'C'; };
const isWall = (tx, ty) => { const c = tileAt(tx, ty); return c === '#' || c === 'X'; };

/* ================= 光线 / 视线 ================= */
function castRay(ox, oy, ang, maxD) {
  const dx = Math.cos(ang), dy = Math.sin(ang);
  let tx = Math.floor(ox / TILE), ty = Math.floor(oy / TILE);
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1;
  const tDX = dx !== 0 ? Math.abs(TILE / dx) : Infinity;
  const tDY = dy !== 0 ? Math.abs(TILE / dy) : Infinity;
  let tMX = dx > 0 ? ((tx + 1) * TILE - ox) / dx : dx < 0 ? (tx * TILE - ox) / dx : Infinity;
  let tMY = dy > 0 ? ((ty + 1) * TILE - oy) / dy : dy < 0 ? (ty * TILE - oy) / dy : Infinity;
  let t = 0;
  for (let guard = 0; guard < 200; guard++) {
    if (tMX < tMY) { t = tMX; tMX += tDX; tx += stepX; } else { t = tMY; tMY += tDY; ty += stepY; }
    if (t >= maxD) return maxD;
    if (blocksLight(tx, ty)) return t;
  }
  return maxD;
}
function los(x0, y0, x1, y1) {
  const d = Math.hypot(x1 - x0, y1 - y0);
  if (d < 1) return true;
  return castRay(x0, y0, Math.atan2(y1 - y0, x1 - x0), d) >= d;
}
function visPoly(ox, oy, a0, a1, n, range, withOrigin) {
  const pts = [];
  if (withOrigin) pts.push(ox, oy);
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n;
    let d = castRay(ox, oy, a, range);
    if (d < range) d = Math.min(range, d + 10); // 照亮一点墙面
    pts.push(ox + Math.cos(a) * d, oy + Math.sin(a) * d);
  }
  return pts;
}
function tracePoly(c, pts) {
  c.beginPath(); c.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
  c.closePath();
}

/* ================= 碰撞 ================= */
function collideCircle(e, r) {
  const x0 = Math.floor((e.x - r) / TILE), x1 = Math.floor((e.x + r) / TILE);
  const y0 = Math.floor((e.y - r) / TILE), y1 = Math.floor((e.y + r) / TILE);
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
    if (!isSolid(tx, ty)) continue;
    const rx = tx * TILE, ry = ty * TILE;
    const cx = clamp(e.x, rx, rx + TILE), cy = clamp(e.y, ry, ry + TILE);
    const dx = e.x - cx, dy = e.y - cy, d2 = dx * dx + dy * dy;
    if (d2 >= r * r) continue;
    const d = Math.sqrt(d2);
    if (d > 0.0001) { e.x += dx / d * (r - d); e.y += dy / d * (r - d); }
    else {
      const l = e.x - rx, rr = rx + TILE - e.x, t = e.y - ry, b = ry + TILE - e.y, m = Math.min(l, rr, t, b);
      if (m === l) e.x = rx - r; else if (m === rr) e.x = rx + TILE + r; else if (m === t) e.y = ry - r; else e.y = ry + TILE + r;
    }
  }
}
function moveEntity(e, dx, dy, r) { e.x += dx; collideCircle(e, r); e.y += dy; collideCircle(e, r); }

/* ================= 寻路 (A*) ================= */
function findPath(sx, sy, gx, gy) {
  if (isSolid(gx, gy)) {
    let found = false;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      if (!isSolid(gx + dx, gy + dy)) { gx += dx; gy += dy; found = true; break; }
    }
    if (!found) return [];
  }
  const N = MW * MH, start = sy * MW + sx, goal = gy * MW + gx;
  if (start === goal) return [];
  const g = new Float32Array(N).fill(Infinity), f = new Float32Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const open = [start]; g[start] = 0; f[start] = Math.abs(gx - sx) + Math.abs(gy - sy);
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (f[open[i]] < f[open[bi]]) bi = i;
    const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (cur === goal) break;
    closed[cur] = 1;
    const cx = cur % MW, cy = (cur / MW) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (isSolid(nx, ny)) continue;
      const ni = ny * MW + nx;
      if (closed[ni]) continue;
      const ng = g[cur] + 1;
      if (ng < g[ni]) {
        if (g[ni] === Infinity) open.push(ni);
        g[ni] = ng; f[ni] = ng + Math.abs(gx - nx) + Math.abs(gy - ny); came[ni] = cur;
      }
    }
  }
  if (came[goal] === -1) return [];
  const path = [];
  for (let c = goal; c !== start; c = came[c]) path.push({ x: c % MW, y: (c / MW) | 0 });
  return path.reverse();
}

/* ================= 预渲染地图 ================= */
function drawBlood(g, x, y, rng, scale = 1) {
  const n = 4 + (rng() * 6 | 0);
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(${70 + rng() * 45 | 0},0,0,${0.45 + rng() * 0.4})`;
    g.beginPath(); g.arc(x + (rng() - 0.5) * 30 * scale, y + (rng() - 0.5) * 30 * scale, (3 + rng() * 11) * scale, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 12; i++) {
    const a = rng() * Math.PI * 2, d = (18 + rng() * 30) * scale;
    g.fillStyle = `rgba(90,0,0,${0.4 + rng() * 0.4})`;
    g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 0.8 + rng() * 2.2, 0, Math.PI * 2); g.fill();
  }
}

function buildMapCanvas() {
  mapCanvas = document.createElement('canvas');
  mapCanvas.width = MW * TILE; mapCanvas.height = MH * TILE;
  const g = mapCanvas.getContext('2d');
  const rng = mulberry32(20261227);
  g.fillStyle = '#050404'; g.fillRect(0, 0, mapCanvas.width, mapCanvas.height);

  // 地板（木地板）
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    if (isWall(x, y)) continue;
    const px = x * TILE, py = y * TILE, base = 34 + (rng() * 10 | 0);
    g.fillStyle = `rgb(${base + 10},${base + 2},${base - 6})`; g.fillRect(px, py, TILE, TILE);
    for (let i = 0; i < 4; i++) {
      const yy = py + i * 12;
      g.fillStyle = `rgba(255,230,200,${0.015 + rng() * 0.03})`; g.fillRect(px, yy + 2, TILE, 4);
      g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(px, yy, TILE, 1);
      g.fillRect(px + (rng() * TILE | 0), yy, 1, 12);
    }
    for (let i = 0; i < 6; i++) {
      g.fillStyle = `rgba(0,0,0,${rng() * 0.3})`;
      g.fillRect(px + rng() * TILE, py + rng() * TILE, rng() * 3 + 1, rng() * 2 + 1);
    }
  }
  // 污渍
  for (let i = 0; i < 140; i++) {
    const x = rng() * mapCanvas.width, y = rng() * mapCanvas.height, r = 20 + rng() * 90;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(0,0,0,${0.15 + rng() * 0.25})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // 拖拽血痕
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (let k = 0; k < 5; k++) {
    let t = floorTiles[(rng() * floorTiles.length) | 0];
    g.strokeStyle = `rgba(70,0,0,${0.25 + rng() * 0.15})`; g.lineWidth = 8 + rng() * 6;
    g.beginPath(); g.moveTo(t.x * TILE + TILE / 2, t.y * TILE + TILE / 2);
    for (let s = 0; s < 7; s++) {
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => !isSolid(t.x + dx, t.y + dy));
      if (!dirs.length) break;
      const [dx, dy] = dirs[(rng() * dirs.length) | 0];
      t = { x: t.x + dx, y: t.y + dy };
      g.lineTo(t.x * TILE + TILE / 2 + (rng() - 0.5) * 12, t.y * TILE + TILE / 2 + (rng() - 0.5) * 12);
    }
    g.stroke();
  }
  // 血迹
  for (const d of decals) drawBlood(g, d.x, d.y, rng, 1.3);
  for (let i = 0; i < 14; i++) {
    const t = floorTiles[(rng() * floorTiles.length) | 0];
    drawBlood(g, t.x * TILE + TILE / 2, t.y * TILE + TILE / 2, rng, 0.8);
  }
  // 抓痕
  for (let i = 0; i < 10; i++) {
    const t = floorTiles[(rng() * floorTiles.length) | 0];
    const x = t.x * TILE + 10, y = t.y * TILE + 10, a = rng() * Math.PI;
    g.strokeStyle = 'rgba(210,190,160,0.09)'; g.lineWidth = 1.2;
    for (let s = 0; s < 4; s++) {
      g.beginPath(); g.moveTo(x + s * 5, y); g.lineTo(x + s * 5 + Math.cos(a) * 26, y + Math.sin(a) * 26); g.stroke();
    }
  }
  // 地上的血字
  const writings = [[6, 7, '别出声'], [40, 27, '它在看着你'], [26, 18, '不要回头']];
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [tx, ty, txt] of writings) {
    if (isSolid(tx, ty)) continue;
    g.save(); g.translate(tx * TILE + TILE / 2, ty * TILE + TILE / 2); g.rotate((rng() - 0.5) * 0.3);
    g.font = 'bold 24px "SimSun","Songti SC",serif';
    g.fillStyle = 'rgba(105,0,0,0.75)'; g.fillText(txt, 0, 0);
    g.fillStyle = 'rgba(90,0,0,0.6)';
    for (let i = 0; i < txt.length; i++) g.fillRect(-txt.length * 12 + i * 24 + 10 + rng() * 6, 10, 2, 6 + rng() * 14);
    g.restore();
  }
  // 墙边阴影
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    if (isWall(x, y)) continue;
    const px = x * TILE, py = y * TILE;
    if (isWall(x, y - 1)) { const gr = g.createLinearGradient(0, py, 0, py + 18); gr.addColorStop(0, 'rgba(0,0,0,0.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(px, py, TILE, 18); }
    if (isWall(x - 1, y)) { const gr = g.createLinearGradient(px, 0, px + 12, 0); gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(px, py, 12, TILE); }
    if (isWall(x + 1, y)) { const gr = g.createLinearGradient(px + TILE, 0, px + TILE - 12, 0); gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(px + TILE - 12, py, 12, TILE); }
  }
  // 墙
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    if (tileAt(x, y) !== '#') continue;
    const px = x * TILE, py = y * TILE;
    g.fillStyle = '#0b0a0b'; g.fillRect(px, py, TILE, TILE);
    g.fillStyle = 'rgba(255,255,255,0.018)';
    for (let i = 0; i < 3; i++) g.fillRect(px + rng() * TILE, py + rng() * TILE, 6 + rng() * 10, 2);
    if (!isWall(x, y + 1)) { // 墙面（伪 3D）
      const gr = g.createLinearGradient(0, py + TILE - 18, 0, py + TILE);
      gr.addColorStop(0, '#1b1514'); gr.addColorStop(1, '#3d302a');
      g.fillStyle = gr; g.fillRect(px, py + TILE - 18, TILE, 18);
      g.fillStyle = 'rgba(90,25,25,0.28)';
      for (let s = 2; s < TILE; s += 8) g.fillRect(px + s, py + TILE - 18, 3, 18);
      g.fillStyle = '#000'; g.fillRect(px, py + TILE - 19, TILE, 1);
      g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(px, py + TILE - 3, TILE, 3);
      if (rng() < 0.12) { g.fillStyle = 'rgba(100,0,0,0.5)'; g.fillRect(px + rng() * 40, py + TILE - 18, 2, 8 + rng() * 10); }
    }
    g.fillStyle = '#231d1b';
    if (!isWall(x, y - 1)) g.fillRect(px, py, TILE, 2);
    if (!isWall(x - 1, y)) g.fillRect(px, py, 2, TILE);
    if (!isWall(x + 1, y)) g.fillRect(px + TILE - 2, py, 2, TILE);
  }
  // 家具
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    if (tileAt(x, y) !== 'o') continue;
    const px = x * TILE, py = y * TILE, kind = (rng() * 3) | 0;
    g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(px + 6, py + 8, TILE - 6, TILE - 6);
    if (kind === 0) { // 木箱
      g.fillStyle = '#4a3320'; g.fillRect(px + 5, py + 5, TILE - 10, TILE - 10);
      g.strokeStyle = '#24170c'; g.lineWidth = 2; g.strokeRect(px + 6, py + 6, TILE - 12, TILE - 12);
      g.beginPath(); g.moveTo(px + 7, py + 7); g.lineTo(px + TILE - 7, py + TILE - 7); g.moveTo(px + TILE - 7, py + 7); g.lineTo(px + 7, py + TILE - 7); g.stroke();
    } else if (kind === 1) { // 桌子
      g.fillStyle = '#3a2416'; g.fillRect(px + 2, py + 6, TILE - 4, TILE - 12);
      g.fillStyle = 'rgba(255,220,180,0.06)'; g.fillRect(px + 2, py + 6, TILE - 4, 3);
      g.fillStyle = '#c9bfa5'; g.save(); g.translate(px + 18, py + 22); g.rotate(rng() - 0.5); g.fillRect(-6, -8, 12, 16); g.restore();
      g.fillStyle = '#ddd5c0'; g.fillRect(px + 32, py + 16, 4, 10); // 蜡烛
      g.fillStyle = '#222'; g.fillRect(px + 33.5, py + 14, 1, 2);
    } else { // 破沙发
      g.fillStyle = '#3a1c1c'; g.beginPath(); g.roundRect ? g.roundRect(px + 3, py + 5, TILE - 6, TILE - 10, 8) : g.rect(px + 3, py + 5, TILE - 6, TILE - 10); g.fill();
      g.fillStyle = '#2a1212'; g.fillRect(px + 3, py + 5, TILE - 6, 9);
      g.fillStyle = 'rgba(200,180,150,0.15)'; g.fillRect(px + 14, py + 22, 8, 3);
    }
  }
  // 衣柜
  for (const c of closets) {
    const px = c.tx * TILE, py = c.ty * TILE;
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(px + 6, py + 8, TILE - 6, TILE - 4);
    g.fillStyle = '#3d2818'; g.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
    g.strokeStyle = '#170d06'; g.lineWidth = 2; g.strokeRect(px + 4, py + 4, TILE - 8, TILE - 8);
    g.beginPath(); g.moveTo(px + TILE / 2, py + 5); g.lineTo(px + TILE / 2, py + TILE - 5); g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 1;
    for (let s = 10; s < TILE - 8; s += 5) {
      g.beginPath(); g.moveTo(px + 8, py + s); g.lineTo(px + TILE / 2 - 4, py + s); g.moveTo(px + TILE / 2 + 4, py + s); g.lineTo(px + TILE - 8, py + s); g.stroke();
    }
    g.fillStyle = '#8a6d3b'; g.fillRect(px + TILE / 2 - 4, py + 21, 2, 6); g.fillRect(px + TILE / 2 + 2, py + 21, 2, 6);
  }
  // 出口大门
  if (exitTile) {
    const px = exitTile.tx * TILE, py = exitTile.ty * TILE;
    g.fillStyle = '#1e2225'; g.fillRect(px - 6, py, TILE + 12, TILE);
    g.fillStyle = '#2d3236'; g.fillRect(px, py + 2, TILE, TILE - 4);
    g.strokeStyle = '#111'; g.lineWidth = 2; g.strokeRect(px + 3, py + 4, TILE - 6, TILE - 8);
    g.beginPath(); g.moveTo(px + TILE / 2, py + 4); g.lineTo(px + TILE / 2, py + TILE - 4); g.stroke();
    for (let s = 0; s < TILE; s += 8) { g.fillStyle = (s / 8) % 2 ? '#6b5a12' : '#151515'; g.fillRect(px + s, py, 8, 4); }
    g.font = 'bold 11px sans-serif'; g.textAlign = 'center'; g.fillStyle = 'rgba(120,200,140,0.35)';
    g.fillText('出口', px + TILE / 2, py + 30);
  }
}

function buildEffects() {
  vignette = document.createElement('canvas');
  vignette.width = Math.max(1, W); vignette.height = Math.max(1, H);
  const v = vignette.getContext('2d');
  const r = Math.hypot(W, H) / 2;
  const gr = v.createRadialGradient(W / 2, H / 2, r * 0.35, W / 2, H / 2, r);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.85)');
  v.fillStyle = gr; v.fillRect(0, 0, W, H);
  if (!grainPatterns.length) {
    for (let k = 0; k < 4; k++) {
      const c = document.createElement('canvas'); c.width = c.height = 160;
      const gc = c.getContext('2d'), img = gc.createImageData(160, 160);
      for (let i = 0; i < img.data.length; i += 4) {
        const v2 = Math.random() * 255 | 0;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v2; img.data[i + 3] = Math.random() * 90 | 0;
      }
      gc.putImageData(img, 0, 0);
      grainPatterns.push(ctx.createPattern(c, 'repeat'));
    }
  }
}

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 1.5);
  W = window.innerWidth; H = window.innerHeight;
  for (const c of [canvas, dark]) { c.width = Math.floor(W * DPR); c.height = Math.floor(H * DPR); }
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  zoom = clamp(Math.min(W, H) / 760, 0.75, 1.5);
  buildEffects();
}

/* ================= 游戏状态 ================= */
let state = 'menu';
let player, monster, fuses, notesRead, elapsed, deathReason;
let camX = 0, camY = 0, danger = 0, hbTimer = 0, eventTimer = 20, deathT = 0, endShown = false;
let flick = 1, flickT = 0, menuT = 0, gameT = 0, lastFlashPoly = null;
let subQueue = [], subT = 0, subGap = 0, hiddenWarned = false, exhaustedWarned = false;
const keys = {};
const mouse = { x: 0, y: 0 };

function resetGame() {
  parseMap();
  player = {
    x: playerStart.x, y: playerStart.y, aim: -Math.PI / 2, flash: true, battery: 100, stamina: 100,
    exhausted: false, hidden: false, closet: null, hx: 0, hy: 0, stepDist: 0, walk: 0
  };
  monster = {
    x: monsterStart.x, y: monsterStart.y, face: Math.PI, state: 'wander', path: [], idle: 2, dormant: 22,
    lastSeen: null, lost: 0, repath: 0, searchLeft: 0, searchOrigin: null, stepT: 0, growlCd: 0, hissCd: 0,
    sees: false, inLight: false, knowsHide: false, enraged: false, anim: 0, moving: false
  };
  fuses = 0; notesRead = 0; elapsed = 0; danger = 0; deathT = 0; endShown = false; deathReason = '';
  eventTimer = rand(18, 30); flick = 1; flickT = 0; hiddenWarned = false; exhaustedWarned = false;
  subQueue = []; subT = 0; subGap = 0; ui.subtitle.classList.remove('show');
  camX = player.x - W / (2 * zoom); camY = player.y - H / (2 * zoom);
  buildMapCanvas();
  updateHUD();
}

/* ================= 字幕 ================= */
function say(text, dur = 3.2, urgent = false) {
  if (urgent) { subQueue = []; subT = 0; subGap = 0; ui.subtitle.classList.remove('show'); }
  subQueue.push({ text, dur });
}
function updateSubtitle(dt) {
  if (subT > 0) { subT -= dt; if (subT <= 0) { ui.subtitle.classList.remove('show'); subGap = 0.45; } return; }
  if (subGap > 0) { subGap -= dt; return; }
  if (subQueue.length) {
    const s = subQueue.shift();
    ui.subtitle.textContent = s.text; ui.subtitle.classList.add('show'); subT = s.dur;
  }
}

/* ================= 玩家 ================= */
const panOf = e => clamp((e.x - (player.hidden ? player.closet.x : player.x)) / 420, -1, 1);

function updatePlayer(dt) {
  const p = player;
  if (p.hidden) { p.stamina = Math.min(100, p.stamina + 22 * dt); if (p.exhausted && p.stamina > 35) p.exhausted = false; return; }
  let ix = 0, iy = 0;
  if (keys.KeyW || keys.ArrowUp) iy -= 1;
  if (keys.KeyS || keys.ArrowDown) iy += 1;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1;
  if (keys.KeyD || keys.ArrowRight) ix += 1;
  const moving = ix !== 0 || iy !== 0;
  const running = (keys.ShiftLeft || keys.ShiftRight) && moving && !p.exhausted;
  if (running) {
    p.stamina -= 26 * dt;
    if (p.stamina <= 0) {
      p.stamina = 0; p.exhausted = true; AudioSys.breath();
      if (!exhaustedWarned) { say('喘不过气了……', 2); exhaustedWarned = true; }
    }
  } else {
    p.stamina = Math.min(100, p.stamina + (moving ? 11 : 20) * dt);
    if (p.exhausted && p.stamina > 35) p.exhausted = false;
  }
  const speed = running ? RUN_SPEED : p.exhausted ? WALK_SPEED * 0.75 : WALK_SPEED;
  if (moving) {
    const l = Math.hypot(ix, iy);
    moveEntity(p, ix / l * speed * dt, iy / l * speed * dt, PLAYER_R);
    p.walk += dt * (running ? 14 : 9);
    p.stepDist += speed * dt;
    const stride = running ? 54 : 40;
    if (p.stepDist > stride) {
      p.stepDist = 0;
      AudioSys.step(running ? 0.28 : 0.1);
      makeNoise(p.x, p.y, running ? 420 : 115);
    }
  }
  const sx = (p.x - camX) * zoom, sy = (p.y - camY) * zoom;
  p.aim = Math.atan2(mouse.y - sy, mouse.x - sx);

  if (p.flash) {
    let drain = 1.1;
    if (monster.inLight) drain *= 3;
    p.battery -= drain * dt;
    if (p.battery <= 0) { p.battery = 0; p.flash = false; AudioSys.click(); say('手电筒……没电了。', 3, true); }
  }
}

function toggleFlash() {
  const p = player;
  if (p.hidden) return;
  if (!p.flash && p.battery <= 0) { say('没电了。得找电池。', 2, true); AudioSys.click(); return; }
  p.flash = !p.flash; AudioSys.click();
}

function nearestInteractable() {
  const p = player;
  let best = null, bd = Infinity;
  for (const it of items) {
    if (it.taken) continue;
    const d = Math.hypot(it.x - p.x, it.y - p.y);
    if (d < 46 && d < bd) { best = { kind: 'item', ref: it }; bd = d; }
  }
  for (const c of closets) {
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d < 60 && d < bd) { best = { kind: 'closet', ref: c }; bd = d; }
  }
  if (exitTile) {
    const d = Math.hypot(exitTile.x - p.x, exitTile.y - p.y);
    if (d < 66 && d < bd) { best = { kind: 'exit' }; bd = d; }
  }
  return best;
}

function interact() {
  const p = player;
  if (p.hidden) { // 离开衣柜
    p.hidden = false; p.x = p.hx; p.y = p.hy; p.closet = null; monster.knowsHide = false; hiddenWarned = false;
    AudioSys.creak(0, 0.14); return;
  }
  const n = nearestInteractable();
  if (!n) return;
  if (n.kind === 'item') {
    const it = n.ref; it.taken = true;
    if (it.type === 'fuse') {
      fuses++; AudioSys.pickup();
      if (fuses < 3) say(`找到一根保险丝。（${fuses}/3）`, 2.8, true);
      else {
        say('三根保险丝都齐了。去一楼南侧的大门！', 3.5, true);
        say('……整栋房子突然安静了。它知道你要走了。', 4);
        monster.enraged = true; monster.dormant = 0;
        if (monster.state !== 'chase') enterSearch({ x: p.x, y: p.y });
        setTimeout(() => { if (state === 'playing') AudioSys.growl(0.7, panOf(monster)); }, 1200);
      }
    } else if (it.type === 'battery') {
      p.battery = Math.min(100, p.battery + 45); AudioSys.pickup();
      say('找到一节电池。', 2, true);
    } else {
      AudioSys.pickup(); openNote(NOTES[Math.min(notesRead, NOTES.length - 1)]); notesRead++;
    }
    updateHUD();
  } else if (n.kind === 'closet') {
    const m = monster, d = Math.hypot(m.x - p.x, m.y - p.y);
    m.knowsHide = m.state === 'chase' && m.sees && d < 400;
    p.hx = p.x; p.hy = p.y; p.hidden = true; p.closet = n.ref; p.flash = false;
    AudioSys.creak(0, 0.14);
    say('（屏住呼吸。）', 2, true);
  } else if (n.kind === 'exit') {
    if (fuses >= 3) win();
    else { say(`大门的电磁锁没有电。还需要 ${3 - fuses} 根保险丝。`, 3, true); AudioSys.knock(0, 0.2); }
  }
}

/* ================= 怪物 ================= */
function setPathTo(m, x, y) {
  m.path = findPath(Math.floor(m.x / TILE), Math.floor(m.y / TILE), Math.floor(x / TILE), Math.floor(y / TILE));
}
function randomNear(pt, r) {
  const ox = Math.floor(pt.x / TILE), oy = Math.floor(pt.y / TILE);
  for (let i = 0; i < 40; i++) {
    const tx = ox + ((Math.random() * (2 * r + 1)) | 0) - r, ty = oy + ((Math.random() * (2 * r + 1)) | 0) - r;
    if (!isSolid(tx, ty)) return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
  }
  return { x: pt.x, y: pt.y };
}
function enterSearch(pt) {
  const m = monster;
  m.state = 'search'; m.searchOrigin = { x: pt.x, y: pt.y }; m.searchLeft = 3; m.idle = 0;
  setPathTo(m, pt.x, pt.y);
}
function makeNoise(x, y, radius) {
  const m = monster;
  if (m.dormant > 0 || m.state === 'chase') return;
  const d = Math.hypot(m.x - x, m.y - y);
  const eff = los(m.x, m.y, x, y) ? radius : radius * 0.6;
  if (d < eff) {
    if (m.state !== 'search' && m.growlCd <= 0) { AudioSys.growl(0.3, panOf(m)); m.growlCd = 6; }
    enterSearch({ x, y });
  }
}
function followPath(m, speed, dt) {
  if (!m.path.length) { m.moving = false; return true; }
  const n = m.path[0], tx = n.x * TILE + TILE / 2, ty = n.y * TILE + TILE / 2;
  const dx = tx - m.x, dy = ty - m.y, d = Math.hypot(dx, dy);
  if (d < 3) { m.path.shift(); return m.path.length === 0; }
  const s = Math.min(speed * dt, d);
  m.x += dx / d * s; m.y += dy / d * s;
  m.face = turnTo(m.face, Math.atan2(dy, dx), dt * 8);
  m.moving = true;
  return false;
}

function updateMonster(dt) {
  const m = monster, p = player;
  m.anim += dt; m.growlCd -= dt; m.hissCd -= dt;
  if (m.dormant > 0) {
    m.dormant -= dt; m.moving = false;
    if (m.dormant <= 0) { say('……远处传来一声低沉的嘶吼。', 3.5); AudioSys.growl(0.3, panOf(m)); }
    return;
  }
  const dx = p.x - m.x, dy = p.y - m.y, d = Math.hypot(dx, dy) || 0.001;
  const range = (p.flash ? 470 : 240) * (m.enraged ? 1.25 : 1);
  m.sees = !p.hidden && d < range && los(m.x, m.y, p.x, p.y);
  const aTo = Math.atan2(m.y - p.y, m.x - p.x);
  m.inLight = p.flash && !p.hidden && d < FLASH_RANGE * (0.6 + 0.4 * flick) && Math.abs(angDiff(aTo, p.aim)) < FLASH_HALF + 0.08 && los(p.x, p.y, m.x, m.y);
  if (m.inLight && m.hissCd <= 0) { AudioSys.hiss(0.35, panOf(m)); m.hissCd = 4; }
  const lightMul = m.inLight ? 0.3 : 1;

  if (m.sees) {
    if (m.state !== 'chase') {
      m.state = 'chase'; m.path = [];
      if (m.growlCd <= 0) { AudioSys.growl(0.65, panOf(m)); m.growlCd = 5; }
      say('跑！', 1.2, true);
    }
    m.lastSeen = { x: p.x, y: p.y }; m.lost = 0;
  }

  if (p.hidden && m.knowsHide) {
    // 它看见你躲进去了
    if (d < 50) { kill('它看见你躲进了衣柜。'); return; }
    m.repath -= dt;
    if (m.repath <= 0) { setPathTo(m, p.x, p.y); m.repath = 0.5; }
    followPath(m, 125, dt);
  } else if (m.state === 'chase') {
    let speed = m.enraged ? 170 : 144;
    if (d < 110) speed *= 1.12;
    if (m.sees) {
      const s = speed * lightMul * dt;
      moveEntity(m, dx / d * s, dy / d * s, MONSTER_R);
      m.face = turnTo(m.face, Math.atan2(dy, dx), dt * 10);
      m.moving = true; m.path = [];
    } else {
      m.lost += dt; m.repath -= dt;
      if (m.repath <= 0 || !m.path.length) { setPathTo(m, m.lastSeen.x, m.lastSeen.y); m.repath = 0.6; }
      const arrived = followPath(m, speed * lightMul, dt);
      if (arrived || m.lost > 7 || Math.hypot(m.x - m.lastSeen.x, m.y - m.lastSeen.y) < 20) enterSearch(m.lastSeen);
    }
  } else if (m.state === 'search') {
    if (m.idle > 0) { m.idle -= dt; m.moving = false; m.face += Math.sin(m.anim * 2.3) * dt * 2.5; }
    else if (followPath(m, (m.enraged ? 125 : 105) * lightMul, dt)) {
      m.searchLeft--; m.idle = rand(0.8, 2);
      if (m.searchLeft <= 0) { m.state = 'wander'; m.idle = rand(1, 3); }
      else { const pt = randomNear(m.searchOrigin, 4); setPathTo(m, pt.x, pt.y); }
    }
  } else { // 游荡
    if (m.idle > 0) {
      m.idle -= dt; m.moving = false;
      if (m.idle <= 0) {
        const near = Math.random() < (m.enraged ? 0.8 : 0.45);
        const pt = near ? randomNear(p, 7) : (() => { const t = pick(floorTiles); return { x: t.x * TILE + TILE / 2, y: t.y * TILE + TILE / 2 }; })();
        setPathTo(m, pt.x, pt.y);
        if (!m.path.length) m.idle = 0.5;
      }
    } else if (followPath(m, (m.enraged ? 95 : 62) * lightMul, dt)) m.idle = rand(1, 3.5);
  }

  // 抓住玩家
  if (!p.hidden && Math.hypot(p.x - m.x, p.y - m.y) < PLAYER_R + MONSTER_R - 4) { kill('黑暗中，一只冰冷的手抓住了你的脚踝。'); return; }

  // 脚步与嘶吼
  if (m.moving) {
    m.stepT -= dt;
    if (m.stepT <= 0) {
      m.stepT = m.state === 'chase' ? 0.3 : m.state === 'search' ? 0.42 : 0.62;
      if (d < 720) AudioSys.step(Math.pow(1 - d / 720, 2) * 0.7, panOf(m), true);
    }
  }
  if (m.state === 'chase' && m.growlCd <= 0 && Math.random() < dt * 0.35) { AudioSys.growl(0.45, panOf(m)); m.growlCd = 4; }

  if (p.hidden && !m.knowsHide && d < 170 && !hiddenWarned) { hiddenWarned = true; say('它就在外面……别动。', 3, true); }
}

/* ================= 结局 ================= */
function kill(reason) {
  if (state !== 'playing') return;
  state = 'dying'; deathT = 0; deathReason = reason;
  ui.hint.textContent = ''; ui.subtitle.classList.remove('show');
  AudioSys.scream(); AudioSys.fadeAmbient(1.5);
}
function win() {
  state = 'win';
  AudioSys.unlock(); AudioSys.fadeAmbient(4);
  ui.hint.textContent = ''; ui.subtitle.classList.remove('show');
  setTimeout(() => {
    ui.end.classList.add('win'); ui.end.classList.remove('hidden');
    ui.endTitle.textContent = '你逃出来了';
    ui.endText.textContent = `电磁锁“咔哒”一声松开。冷风灌进你的肺里。\n身后，老宅的每一扇窗户同时亮起——\n然后，一扇接一扇地熄灭了。\n\n用时 ${fmtTime(elapsed)} · 日记 ${notesRead}/${TOTAL_NOTES}`;
  }, 1800);
}
function showDeath() {
  endShown = true;
  ui.end.classList.remove('win'); ui.end.classList.remove('hidden');
  ui.endTitle.textContent = '它找到你了';
  ui.endText.textContent = `${deathReason}\n\n存活 ${fmtTime(elapsed)} · 保险丝 ${fuses}/3 · 日记 ${notesRead}/${TOTAL_NOTES}`;
}

/* ================= 日记 / 暂停 ================= */
function openNote(text) { state = 'note'; ui.noteText.textContent = text; ui.noteOv.classList.remove('hidden'); ui.hint.textContent = ''; }
function closeNote() {
  if (state !== 'note') return;
  ui.noteOv.classList.add('hidden'); state = 'playing';
  if (notesRead === 1) say('得小心点……', 2);
}
function pauseGame() { if (state !== 'playing') return; state = 'paused'; ui.pause.classList.remove('hidden'); AudioSys.setTension(0); }
function resumeGame() { if (state !== 'paused') return; state = 'playing'; ui.pause.classList.add('hidden'); }

/* ================= 每帧更新 ================= */
function updateHUD() {
  if (!player) return;
  ui.battery.style.width = player.battery + '%';
  ui.battery.classList.toggle('low', player.battery < 20);
  ui.stamina.style.width = player.stamina + '%';
  ui.stamina.classList.toggle('tired', player.exhausted);
  ui.fuse.textContent = fuses;
  ui.objFuse.classList.toggle('done', fuses >= 3);
  ui.notes.textContent = notesRead;
}
function updateHint() {
  const p = player;
  let txt = '';
  if (p.hidden) txt = '[E] 离开衣柜';
  else {
    const n = nearestInteractable();
    if (n) {
      if (n.kind === 'item') txt = { fuse: '[E] 拾取保险丝', battery: '[E] 拾取电池', note: '[E] 阅读日记' }[n.ref.type];
      else if (n.kind === 'closet') txt = '[E] 躲进衣柜';
      else txt = fuses >= 3 ? '[E] 装上保险丝，打开大门' : '[E] 检查大门';
    }
  }
  if (ui.hint.textContent !== txt) ui.hint.textContent = txt;
}
function updateDanger(dt) {
  const m = monster, p = player;
  const d = Math.hypot(m.x - p.x, m.y - p.y);
  let target = m.dormant > 0 ? 0 : clamp(1 - d / 520, 0, 1);
  if (m.state === 'chase') target = Math.max(target, 0.55);
  if (p.hidden && m.knowsHide) target = Math.max(target, 0.8);
  danger = lerp(danger, target, Math.min(1, dt * 2));
  AudioSys.setTension(danger);
  hbTimer -= dt;
  if (danger > 0.08 && hbTimer <= 0) { AudioSys.heartbeat(0.18 + danger * 0.7); hbTimer = lerp(1.2, 0.36, danger); }
}
function updateFlicker(dt) {
  let target = 1;
  if (flickT > 0) { flickT -= dt; if (Math.random() < 0.5) target = rand(0.05, 0.5); }
  else if (player.battery < 20 && Math.random() < 0.06) target = rand(0.15, 0.6);
  else if (monster.state === 'chase' && Math.hypot(monster.x - player.x, monster.y - player.y) < 260 && Math.random() < 0.12) target = rand(0.2, 0.7);
  flick = target < flick ? target : lerp(flick, 1, Math.min(1, dt * 8));
}
function updateEvents(dt) {
  eventTimer -= dt;
  if (eventTimer > 0) return;
  eventTimer = rand(16, 34);
  const r = Math.random(), pan = rand(-1, 1);
  if (r < 0.28) AudioSys.whisper(pan);
  else if (r < 0.5) { AudioSys.knock(pan, 0.35); if (Math.random() < 0.5) say('（咚、咚、咚……有什么在敲墙。）', 3); }
  else if (r < 0.7) flickT = 1.3;
  else if (r < 0.88) AudioSys.creak(pan);
  else say(pick(['……好像有人在叫我的名字。', '别回头。', '这里的空气越来越冷了。', '刚才那是……脚步声吗？']), 3);
}
function updateCamera(dt) {
  const p = player;
  const cx = p.hidden ? p.closet.x : p.x, cy = p.hidden ? p.closet.y : p.y;
  const tx = cx - W / (2 * zoom), ty = cy - H / (2 * zoom);
  const k = Math.min(1, dt * 8);
  camX = lerp(camX, tx, k); camY = lerp(camY, ty, k);
}

function update(dt) {
  elapsed += dt;
  updatePlayer(dt);
  updateMonster(dt);
  if (state !== 'playing') return;
  updateDanger(dt); updateFlicker(dt); updateEvents(dt); updateHint(); updateHUD();
}

/* ================= 绘制 ================= */
function drawItems(t) {
  for (const it of items) {
    if (it.taken) continue;
    ctx.save(); ctx.translate(it.x, it.y + Math.sin(t * 2 + it.x) * 1.5);
    if (it.type === 'fuse') {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 24);
      g.addColorStop(0, 'rgba(255,200,70,0.4)'); g.addColorStop(1, 'rgba(255,200,70,0)');
      ctx.fillStyle = g; ctx.fillRect(-24, -24, 48, 48);
      ctx.rotate(0.6);
      ctx.fillStyle = '#bdbdbd'; ctx.fillRect(-4.5, -12, 9, 5); ctx.fillRect(-4.5, 7, 9, 5);
      ctx.fillStyle = 'rgba(255,225,140,0.9)'; ctx.fillRect(-3.5, -7, 7, 14);
      ctx.strokeStyle = '#7a5410'; ctx.lineWidth = 1; ctx.beginPath();
      ctx.moveTo(0, -7); ctx.lineTo(2, -3); ctx.lineTo(-2, 1); ctx.lineTo(2, 4); ctx.lineTo(0, 7); ctx.stroke();
    } else if (it.type === 'battery') {
      ctx.rotate(-0.4);
      ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(-4, -8, 12, 20);
      ctx.fillStyle = '#1d1d1d'; ctx.fillRect(-5, -10, 10, 20);
      ctx.fillStyle = '#4f9a52'; ctx.fillRect(-5, -10, 10, 7);
      ctx.fillStyle = '#ccc'; ctx.fillRect(-2, -13, 4, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(-4, -9, 2, 18);
    } else {
      ctx.rotate(0.3);
      ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(-8, -9, 19, 23);
      ctx.fillStyle = '#d6cdb2'; ctx.fillRect(-10, -12, 19, 23);
      ctx.fillStyle = 'rgba(40,30,25,0.55)';
      for (let i = 0; i < 5; i++) ctx.fillRect(-7, -8 + i * 4, 12 - (i === 4 ? 6 : 0), 1);
      ctx.fillStyle = 'rgba(120,0,0,0.6)'; ctx.beginPath(); ctx.arc(5, 7, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}

function drawPlayer() {
  const p = player, bob = Math.sin(p.walk) * 1.6;
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.aim);
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(2, 3, 15, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2b2f38';
  ctx.fillRect(2 + bob, 5, 13, 5);   // 右臂
  ctx.fillRect(2 - bob, -10, 9, 5);  // 左臂
  ctx.fillStyle = '#8c8c8c'; ctx.fillRect(13 + bob, 4, 9, 7); // 手电
  ctx.fillStyle = p.flash ? '#fff3c4' : '#444'; ctx.fillRect(21 + bob, 5, 2, 5);
  ctx.fillStyle = '#3b4452'; ctx.beginPath(); ctx.ellipse(0, 0, 9, 14, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#18161a'; ctx.beginPath(); ctx.arc(1, 0, 7.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#b39c82'; ctx.beginPath(); ctx.arc(5, 0, 3, -1.2, 1.2); ctx.fill();
  ctx.restore();
}

function drawMonsterBody(t) {
  const m = monster;
  ctx.save();
  ctx.translate(m.x + (m.inLight ? rand(-1.5, 1.5) : 0), m.y + (m.inLight ? rand(-1.5, 1.5) : 0));
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.beginPath(); ctx.ellipse(0, 5, 26, 22, 0, 0, Math.PI * 2); ctx.fill();
  ctx.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * Math.PI * 2 + Math.sin(t * 0.7 + i) * 0.3;
    const len = 26 + Math.sin(t * 3 + i * 1.7) * 8;
    ctx.strokeStyle = 'rgba(8,2,8,0.85)'; ctx.lineWidth = 2 + (i % 3);
    ctx.beginPath(); ctx.moveTo(0, 0);
    const wob = 0.5 * Math.sin(t * 2 + i);
    ctx.quadraticCurveTo(Math.cos(a + wob) * len * 0.6, Math.sin(a + wob) * len * 0.6, Math.cos(a) * len, Math.sin(a) * len);
    ctx.stroke();
  }
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2 + t * 0.9, r = 6 + Math.sin(t * 4 + i) * 2;
    ctx.fillStyle = 'rgba(6,0,6,0.82)';
    ctx.beginPath(); ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 13 + Math.sin(t * 6 + i * 1.3) * 2.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.rotate(m.face);
  const sp = m.state === 'chase' ? 13 : 4;
  for (const s of [-1, 1]) {
    const sw = Math.sin(t * sp + (s > 0 ? 0 : Math.PI)) * 6;
    const hx = 32 + sw, hy = s * (11 + sw * 0.3);
    ctx.strokeStyle = '#140a12'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(4, s * 10); ctx.quadraticCurveTo(18, s * (17 + sw * 0.5), hx, hy); ctx.stroke();
    ctx.strokeStyle = '#8f8574'; ctx.lineWidth = 1.4;
    for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + 8, hy + k * 3.5); ctx.stroke(); }
  }
  ctx.fillStyle = '#d6cfbf'; ctx.beginPath(); ctx.ellipse(7, 0, 8, 10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#000';
  ctx.beginPath(); ctx.ellipse(10, -3.6, 2.2, 2.8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(10, 3.6, 2.2, 2.8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(4, 0, 1.5, 4.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawMonsterEyes(t, ox, oy) {
  const m = monster, d = Math.hypot(m.x - ox, m.y - oy);
  if (d > 650 || !los(ox, oy, m.x, m.y)) return;
  const blink = Math.sin(t * 1.3 + 2) > 0.96 ? 0.1 : 1;
  const a = clamp(1 - d / 650, 0, 1) * 0.95 * blink;
  ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(m.face);
  ctx.globalCompositeOperation = 'lighter';
  for (const s of [-1, 1]) {
    const g = ctx.createRadialGradient(10, s * 3.6, 0, 10, s * 3.6, 8);
    g.addColorStop(0, `rgba(255,40,25,${a})`); g.addColorStop(1, 'rgba(255,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(10, s * 3.6, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = `rgba(255,210,190,${a})`; ctx.beginPath(); ctx.arc(10, s * 3.6, 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawExitLamp(t) {
  if (!exitTile) return;
  const open = fuses >= 3, pulse = 0.6 + 0.4 * Math.sin(t * (open ? 5 : 2));
  const x = exitTile.x, y = exitTile.ty * TILE + 8;
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  const col = open ? '80,255,120' : '255,40,30';
  const g = ctx.createRadialGradient(x, y, 0, x, y, 46);
  g.addColorStop(0, `rgba(${col},${0.5 * pulse})`); g.addColorStop(1, `rgba(${col},0)`);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 46, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = `rgba(${col},${0.9 * pulse + 0.1})`; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawFace(cx, cy, s, t) {
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.sin(t * 43) * 0.035);
  // 头发
  ctx.strokeStyle = '#060505'; ctx.lineWidth = s * 0.014;
  const r = mulberry32(7);
  for (let i = 0; i < 70; i++) {
    const a = -Math.PI + (i / 69) * Math.PI;
    const x0 = Math.cos(a) * s * 0.3, y0 = Math.sin(a) * s * 0.42 - s * 0.02;
    ctx.beginPath(); ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(x0 * 1.35 + (r() - 0.5) * s * 0.1, y0 + s * 0.35, x0 * 1.2 + (r() - 0.5) * s * 0.15, y0 + s * (0.6 + r() * 0.4));
    ctx.stroke();
  }
  // 脸
  const g = ctx.createRadialGradient(0, -s * 0.05, s * 0.04, 0, 0, s * 0.48);
  g.addColorStop(0, '#e9e2d3'); g.addColorStop(0.55, '#a49c8c'); g.addColorStop(1, '#1e1b18');
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, s * 0.29, s * 0.42, 0, 0, Math.PI * 2); ctx.fill();
  // 裂纹
  ctx.strokeStyle = 'rgba(40,20,20,0.6)'; ctx.lineWidth = s * 0.004;
  for (let k = 0; k < 6; k++) {
    let x = (r() - 0.5) * s * 0.4, y = (r() - 0.7) * s * 0.5;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let j = 0; j < 5; j++) { x += (r() - 0.5) * s * 0.07; y += r() * s * 0.05; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // 眼窝
  for (const side of [-1, 1]) {
    const ex = side * s * 0.11, ey = -s * 0.07;
    const eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, s * 0.13);
    eg.addColorStop(0, '#000'); eg.addColorStop(0.65, '#000'); eg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = eg; ctx.beginPath(); ctx.ellipse(ex, ey, s * 0.105, s * 0.13, side * 0.25, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex + side * s * 0.012, ey + s * 0.012, s * 0.013, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(130,0,0,0.9)'; ctx.lineWidth = s * 0.013;
    ctx.beginPath(); ctx.moveTo(ex, ey + s * 0.09); ctx.lineTo(ex + side * s * 0.012, ey + s * 0.09 + s * 0.28 * Math.min(1, t * 2)); ctx.stroke();
  }
  // 嘴
  const a = s * 0.135, b = s * (0.12 + Math.min(t, 0.35) * 0.32), my = s * 0.21;
  ctx.fillStyle = '#000'; ctx.beginPath(); ctx.ellipse(0, my, a, b, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(90,0,0,0.8)'; ctx.beginPath(); ctx.ellipse(0, my + b * 0.4, a * 0.5, b * 0.35, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#d9d0b6';
  const tw = a * 0.16;
  for (let x = -a * 0.85; x <= a * 0.86; x += tw * 1.05) {
    const e = Math.sqrt(Math.max(0, 1 - (x / a) ** 2)) * b;
    ctx.beginPath(); ctx.moveTo(x - tw / 2, my - e); ctx.lineTo(x + tw / 2, my - e); ctx.lineTo(x, my - e + s * 0.055); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - tw / 2, my + e); ctx.lineTo(x + tw / 2, my + e); ctx.lineTo(x, my + e - s * 0.05); ctx.fill();
  }
  ctx.restore();
}

function drawJumpscare() {
  const t = deathT;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = (t < 0.7 && Math.floor(t * 22) % 2) ? '#2a0000' : '#000';
  ctx.fillRect(0, 0, W, H);
  if (t < 1.6) {
    const s = Math.min(W, H) * (0.8 + Math.min(t, 0.25) * 2.2 + t * 0.15);
    const j = t < 1 ? 18 : 6;
    drawFace(W / 2 + rand(-j, j), H / 2 + rand(-j, j) + s * 0.05, s, t);
    for (let i = 0; i < 6; i++) {
      const y = rand(0, H), h = rand(4, 40);
      ctx.drawImage(canvas, 0, y * DPR, W * DPR, h * DPR, rand(-40, 40), y, W, h);
    }
    ctx.fillStyle = `rgba(160,0,0,${0.25 + Math.random() * 0.2})`; ctx.globalCompositeOperation = 'multiply';
    ctx.fillRect(0, 0, W, H); ctx.globalCompositeOperation = 'source-over';
  }
  ctx.fillStyle = grainPatterns[(Math.random() * 4) | 0]; ctx.globalAlpha = 0.35;
  ctx.save(); ctx.translate(rand(0, 160), rand(0, 160)); ctx.fillRect(-160, -160, W + 320, H + 320); ctx.restore();
  ctx.globalAlpha = 1;
}

function render() {
  const p = player, t = gameT;
  if (state === 'dying' && deathT > 0.05) { drawJumpscare(); return; }
  const shakeAmt = danger * danger * 3.5;
  const sx = rand(-1, 1) * shakeAmt, sy = rand(-1, 1) * shakeAmt;
  const T = DPR * zoom;
  const ex = -(camX + sx) * T, ey = -(camY + sy) * T;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(T, 0, 0, T, ex, ey);
  ctx.drawImage(mapCanvas, 0, 0);
  drawItems(t);
  drawMonsterBody(t);
  if (!p.hidden) drawPlayer();

  // ---- 黑暗遮罩 ----
  const ox = p.hidden ? p.closet.x : p.x, oy = p.hidden ? p.closet.y : p.y;
  dctx.setTransform(1, 0, 0, 1, 0, 0);
  dctx.globalCompositeOperation = 'source-over';
  dctx.clearRect(0, 0, dark.width, dark.height);
  dctx.fillStyle = 'rgba(0,0,0,0.985)'; dctx.fillRect(0, 0, dark.width, dark.height);
  dctx.setTransform(T, 0, 0, T, ex, ey);
  dctx.globalCompositeOperation = 'destination-out';
  const ambR = p.hidden ? 170 : AMBIENT_RANGE;
  const amb = visPoly(ox, oy, 0, Math.PI * 2, 90, ambR, false);
  let gr = dctx.createRadialGradient(ox, oy, 0, ox, oy, ambR);
  gr.addColorStop(0, `rgba(0,0,0,${p.hidden ? 0.5 : 0.62})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
  dctx.fillStyle = gr; tracePoly(dctx, amb); dctx.fill();

  lastFlashPoly = null;
  if (p.flash && !p.hidden) {
    const batt = clamp(p.battery / 30, 0, 1);
    const range = FLASH_RANGE * (0.55 + 0.45 * batt) * (0.7 + 0.3 * flick);
    const fx = p.x + Math.cos(p.aim) * 10, fy = p.y + Math.sin(p.aim) * 10;
    const poly = visPoly(fx, fy, p.aim - FLASH_HALF, p.aim + FLASH_HALF, 150, range, true);
    gr = dctx.createRadialGradient(fx, fy, 8, fx, fy, range);
    gr.addColorStop(0, `rgba(0,0,0,${flick})`);
    gr.addColorStop(0.55, `rgba(0,0,0,${0.85 * flick})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    dctx.fillStyle = gr; tracePoly(dctx, poly); dctx.fill();
    lastFlashPoly = { poly, fx, fy, range };
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(dark, 0, 0);

  // ---- 光的暖色调 & 黑暗中的光源 ----
  ctx.setTransform(T, 0, 0, T, ex, ey);
  if (lastFlashPoly) {
    const { poly, fx, fy, range } = lastFlashPoly;
    ctx.globalCompositeOperation = 'lighter';
    gr = ctx.createRadialGradient(fx, fy, 0, fx, fy, range);
    gr.addColorStop(0, `rgba(255,190,110,${0.09 * flick})`); gr.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = gr; tracePoly(ctx, poly); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  drawExitLamp(t);
  drawMonsterEyes(t, ox, oy);

  // ---- 屏幕空间后期 ----
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (p.hidden) {
    ctx.fillStyle = 'rgba(0,0,0,0.92)';
    for (let y = 0; y < H; y += 26) ctx.fillRect(0, y, W, 17);
  }
  if (danger > 0.5 && Math.random() < danger * 0.12) {
    for (let i = 0; i < 3; i++) {
      const y = rand(0, H), h = rand(3, 24);
      ctx.drawImage(canvas, 0, y * DPR, W * DPR, h * DPR, rand(-22, 22) * danger, y, W, h);
    }
  }
  if (danger > 0.05) {
    const pulse = 0.55 + 0.45 * Math.sin(t * lerp(5, 14, danger));
    ctx.fillStyle = `rgba(110,0,0,${danger * 0.22 * pulse})`; ctx.fillRect(0, 0, W, H);
  }
  ctx.drawImage(vignette, 0, 0, W, H);
  if (grainPatterns.length) {
    ctx.globalAlpha = 0.06 + danger * 0.14;
    ctx.fillStyle = grainPatterns[(t * 24 | 0) % 4];
    ctx.save(); ctx.translate(-rand(0, 160), -rand(0, 160)); ctx.fillRect(0, 0, W + 160, H + 160); ctx.restore();
    ctx.globalAlpha = 1;
  }
}

/* ================= 主循环 ================= */
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  gameT += dt;
  if (state === 'playing') { update(dt); updateCamera(dt); }
  else if (state === 'dying') { deathT += dt; if (deathT > 1.9 && !endShown) showDeath(); }
  else if (state === 'menu') {
    menuT += dt;
    player.aim = -Math.PI / 2 + Math.sin(menuT * 0.45) * 1.3;
    if (Math.random() < 0.01) flickT = 0.4;
    updateFlicker(dt); updateCamera(dt);
  } else if (state === 'win') { danger = lerp(danger, 0, dt); }
  updateSubtitle(dt);
  render();
  requestAnimationFrame(loop);
}

function startGame() {
  AudioSys.init(); AudioSys.startAmbient();
  resetGame();
  ui.menu.classList.add('hidden'); ui.end.classList.add('hidden'); ui.pause.classList.add('hidden'); ui.noteOv.classList.add('hidden');
  ui.hud.classList.remove('hidden');
  state = 'playing';
  say('……头好痛。我怎么会在这里？', 3);
  say('大门被锁住了。得找到 3 根保险丝，给门锁通电。', 4.5);
}

/* ================= 输入 ================= */
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (state === 'playing') {
    if (e.code === 'KeyE') interact();
    else if (e.code === 'KeyF') toggleFlash();
    else if (e.code === 'Escape' || e.code === 'KeyP') pauseGame();
  } else if (state === 'note') {
    if (['KeyE', 'Escape', 'Space', 'Enter'].includes(e.code)) closeNote();
  } else if (state === 'paused') {
    if (e.code === 'Escape' || e.code === 'KeyP') resumeGame();
  } else if (state === 'menu' && e.code === 'Enter') startGame();
  else if ((state === 'win' || state === 'dying') && !ui.end.classList.contains('hidden') && e.code === 'Enter') startGame();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; pauseGame(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
window.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
window.addEventListener('resize', resize);
ui.noteOv.addEventListener('click', closeNote);
$('start-btn').addEventListener('click', startGame);
$('restart-btn').addEventListener('click', startGame);
$('resume-btn').addEventListener('click', resumeGame);

resize();
mouse.x = W / 2; mouse.y = H / 2;
resetGame();
requestAnimationFrame(loop);
})();
