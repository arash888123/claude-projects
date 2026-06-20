'use strict';

// ── Canvas ─────────────────────────────────────────────────────────────────
const canvas = document.getElementById('gameCanvas');
const ctx    = canvas.getContext('2d');
canvas.width  = 900;
canvas.height = 650;

// ── Constants ──────────────────────────────────────────────────────────────
const TILE             = 40;
const PLAYER_R         = 13;
const ENEMY_R          = 13;
const BULLET_R         = 3;
const PLAYER_SPEED     = 3.2;
const BULLET_SPEED     = 13;
const ENEMY_SPEED      = 0.95;
const ENEMY_BULLET_SPD = 5.5;
const MAX_AMMO         = 30;
const RELOAD_MS        = 2000;
const FIRE_RATE_MS     = 130;   // semi-auto (~8 rps)
const PLAYER_HP        = 100;
const ENEMY_HP         = 100;
const PLAYER_DMG       = 34;    // 3 shots to kill enemy
const ENEMY_DMG        = 18;    // ~5-6 hits to kill player
const SIGHT_RANGE      = 430;
const BULLET_FRAMES    = 85;    // lifetime in frames

// ── Walls ──────────────────────────────────────────────────────────────────
// Each wall: { x, y, w, h }
const walls = [
  // Outer border
  { x: 0,   y: 0,   w: 900, h: 8   },
  { x: 0,   y: 642, w: 900, h: 8   },
  { x: 0,   y: 0,   w: 8,   h: 650 },
  { x: 892, y: 0,   w: 8,   h: 650 },
  // Cover blocks
  { x: 175, y: 80,  w: 80,  h: 155 },
  { x: 370, y: 195, w: 155, h: 40  },
  { x: 625, y: 80,  w: 80,  h: 155 },
  { x: 75,  y: 340, w: 40,  h: 130 },
  { x: 395, y: 355, w: 40,  h: 155 },
  { x: 695, y: 340, w: 130, h: 40  },
  { x: 255, y: 510, w: 115, h: 40  },
  { x: 545, y: 478, w: 85,  h: 85  },
];

// ── Player ─────────────────────────────────────────────────────────────────
const player = {
  x: 120, y: 560,
  r: PLAYER_R,
  angle: 0,
  hp: PLAYER_HP,
  ammo: MAX_AMMO,
  reloading: false,
  reloadStart: 0,
  lastShot: 0,
};
const playerBullets = [];

// ── Enemies ────────────────────────────────────────────────────────────────
function makeEnemy(x, y, patrol, fireInterval) {
  return {
    x, y,
    r: ENEMY_R,
    angle: Math.PI,
    hp: ENEMY_HP,
    dead: false,
    state: 'patrol',       // 'patrol' | 'alert'
    patrol,
    patrolIdx: 0,
    lastShot: 0,
    fireInterval,
    alertFrames: 0,
    canSee: false,
    bullets: [],
  };
}

const enemies = [
  makeEnemy(760, 140, [{ x: 760, y: 140 }, { x: 760, y: 360 }], 1400),
  makeEnemy(500, 115, [{ x: 320, y: 115 }, { x: 700, y: 115 }], 1850),
];

// ── Input state ────────────────────────────────────────────────────────────
const keys = {};
let mouseX    = canvas.width / 2;
let mouseY    = canvas.height / 2;
let mouseHeld = false;
let gameState = 'playing';   // 'playing' | 'won' | 'lost'

document.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (k === 'r') tryReload();
  if (['w', 'a', 's', 'd', ' '].includes(k)) e.preventDefault();
});
document.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });

canvas.addEventListener('mousemove', e => {
  const rect = canvas.getBoundingClientRect();
  mouseX = (e.clientX - rect.left) * (canvas.width  / rect.width);
  mouseY = (e.clientY - rect.top)  * (canvas.height / rect.height);
});
canvas.addEventListener('mousedown', e => { if (e.button === 0) mouseHeld = true; });
canvas.addEventListener('mouseup',   e => { if (e.button === 0) mouseHeld = false; });
document.addEventListener('mouseup', e => { if (e.button === 0) mouseHeld = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());

// ── DOM refs ───────────────────────────────────────────────────────────────
const elHpFill     = document.getElementById('hp-fill');
const elHpVal      = document.getElementById('hp-val');
const elAmmo       = document.getElementById('ammo');
const elHudReload  = document.getElementById('hud-reload');
const elReloadFill = document.getElementById('reload-fill');
const elOverlay    = document.getElementById('overlay');
const elOverlayMsg = document.getElementById('overlay-msg');

// ── Math / collision helpers ───────────────────────────────────────────────
function dst(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

// Liang-Barsky segment-vs-AABB test
function lineHitsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
  const dx = x2 - x1, dy = y2 - y1;
  const ps = [-dx,  dx, -dy,  dy];
  const qs = [x1 - rx, rx + rw - x1, y1 - ry, ry + rh - y1];
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 4; i++) {
    if (ps[i] === 0) { if (qs[i] < 0) return false; continue; }
    const t = qs[i] / ps[i];
    if (ps[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else            { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t0 <= t1;
}

function hasLOS(ax, ay, bx, by) {
  for (const w of walls) {
    if (lineHitsRect(ax, ay, bx, by, w.x, w.y, w.w, w.h)) return false;
  }
  return true;
}

// Circle vs AABB overlap
function circleHitsRect(cx, cy, r, rx, ry, rw, rh) {
  const nx = Math.max(rx, Math.min(cx, rx + rw));
  const ny = Math.max(ry, Math.min(cy, ry + rh));
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
}

function collidesWalls(cx, cy, r) {
  for (const w of walls) {
    if (circleHitsRect(cx, cy, r, w.x, w.y, w.w, w.h)) return true;
  }
  return false;
}

// Axis-separated slide movement; prevents sticking to walls
function slideMove(entity, dx, dy) {
  const nx = entity.x + dx;
  if (!collidesWalls(nx, entity.y, entity.r)) entity.x = nx;
  const ny = entity.y + dy;
  if (!collidesWalls(entity.x, ny, entity.r)) entity.y = ny;
}

// ── Reload ─────────────────────────────────────────────────────────────────
function tryReload() {
  if (player.reloading || player.ammo >= MAX_AMMO || gameState !== 'playing') return;
  player.reloading   = true;
  player.reloadStart = performance.now();
  elHudReload.style.display = 'flex';
}

// ── Shooting ───────────────────────────────────────────────────────────────
function tryShoot(now) {
  if (player.reloading) return;
  if (player.ammo <= 0) { tryReload(); return; }
  if (now - player.lastShot < FIRE_RATE_MS) return;
  player.lastShot = now;

  const moving = keys['w'] || keys['a'] || keys['s'] || keys['d'];
  const spread  = moving ? 0.13 : 0.03;
  const ang     = player.angle + (Math.random() - 0.5) * spread * 2;

  playerBullets.push({
    x: player.x + Math.cos(ang) * (PLAYER_R + 5),
    y: player.y + Math.sin(ang) * (PLAYER_R + 5),
    dx: Math.cos(ang) * BULLET_SPEED,
    dy: Math.sin(ang) * BULLET_SPEED,
    life: BULLET_FRAMES,
  });
  player.ammo--;
  refreshHUD();
}

function enemyShoot(en) {
  const ang    = Math.atan2(player.y - en.y, player.x - en.x);
  const spread = 0.09;
  const a      = ang + (Math.random() - 0.5) * spread * 2;
  en.bullets.push({
    x: en.x + Math.cos(a) * (ENEMY_R + 5),
    y: en.y + Math.sin(a) * (ENEMY_R + 5),
    dx: Math.cos(a) * ENEMY_BULLET_SPD,
    dy: Math.sin(a) * ENEMY_BULLET_SPD,
    life: BULLET_FRAMES,
  });
}

// ── Bullet update ──────────────────────────────────────────────────────────
// onHit(bullet) → true if bullet should be removed on hit
function updateBullets(bullets, onHit) {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.x += b.dx;
    b.y += b.dy;
    b.life--;

    let remove = b.life <= 0;

    if (!remove) {
      for (const w of walls) {
        if (b.x >= w.x && b.x <= w.x + w.w && b.y >= w.y && b.y <= w.y + w.h) {
          remove = true; break;
        }
      }
    }

    if (!remove && onHit(b)) remove = true;

    if (remove) bullets.splice(i, 1);
  }
}

// ── UI ─────────────────────────────────────────────────────────────────────
function refreshHUD() {
  const pct = Math.max(0, player.hp) / PLAYER_HP;
  elHpFill.style.width      = (pct * 100) + '%';
  elHpFill.style.background = pct > 0.5 ? '#4caf50' : pct > 0.25 ? '#ff9800' : '#f44336';
  elHpVal.textContent       = Math.max(0, player.hp);
  elAmmo.textContent        = `${player.ammo} / ${MAX_AMMO}`;
}

function showOverlay(won) {
  if (gameState !== 'playing') return;
  gameState = won ? 'won' : 'lost';
  elOverlay.style.display  = 'flex';
  elOverlayMsg.textContent = won ? 'ROUND WON' : 'ROUND LOST';
  elOverlayMsg.style.color = won ? '#4caf50' : '#f44336';
}

function resetGame() {
  player.x = 120; player.y = 560;
  player.hp = PLAYER_HP; player.ammo = MAX_AMMO;
  player.reloading = false; player.lastShot = 0;
  playerBullets.length = 0;

  const starts = [
    { x: 760, y: 140, patrolIdx: 0 },
    { x: 500, y: 115, patrolIdx: 0 },
  ];
  enemies.forEach((en, i) => {
    en.x = starts[i].x; en.y = starts[i].y;
    en.hp = ENEMY_HP; en.dead = false;
    en.bullets.length = 0;
    en.state = 'patrol'; en.patrolIdx = 0;
    en.canSee = false; en.alertFrames = 0;
    en.lastShot = 0;
  });

  gameState = 'playing';
  elOverlay.style.display    = 'none';
  elHudReload.style.display  = 'none';
  refreshHUD();
}

document.getElementById('restart-btn').addEventListener('click', resetGame);

// ── Update ─────────────────────────────────────────────────────────────────
function update(now) {
  if (gameState !== 'playing') return;

  // Reload progress
  if (player.reloading) {
    const prog = Math.min(1, (now - player.reloadStart) / RELOAD_MS);
    elReloadFill.style.width = (prog * 100) + '%';
    if (prog >= 1) {
      player.reloading          = false;
      player.ammo               = MAX_AMMO;
      elHudReload.style.display = 'none';
      refreshHUD();
    }
  }

  // Player aim toward mouse
  player.angle = Math.atan2(mouseY - player.y, mouseX - player.x);

  // Player movement
  let dx = 0, dy = 0;
  if (keys['w']) dy -= PLAYER_SPEED;
  if (keys['s']) dy += PLAYER_SPEED;
  if (keys['a']) dx -= PLAYER_SPEED;
  if (keys['d']) dx += PLAYER_SPEED;
  if (dx !== 0 && dy !== 0) { dx *= 0.7071; dy *= 0.7071; }
  slideMove(player, dx, dy);

  // Shoot
  if (mouseHeld) tryShoot(now);

  // Player bullets → check enemy hits
  updateBullets(playerBullets, b => {
    for (const en of enemies) {
      if (!en.dead && dst(b.x, b.y, en.x, en.y) < ENEMY_R + BULLET_R) {
        en.hp -= PLAYER_DMG;
        if (en.hp <= 0) { en.hp = 0; en.dead = true; }
        return true;
      }
    }
    return false;
  });

  // Enemy AI + their bullets
  for (const en of enemies) {
    if (en.dead) continue;

    const d    = dst(en.x, en.y, player.x, player.y);
    en.canSee  = d < SIGHT_RANGE && hasLOS(en.x, en.y, player.x, player.y);

    if (en.canSee) {
      en.state       = 'alert';
      en.alertFrames = 100;
      en.angle       = Math.atan2(player.y - en.y, player.x - en.x);
      if (now - en.lastShot > en.fireInterval) {
        enemyShoot(en);
        en.lastShot = now;
      }
    } else if (en.alertFrames > 0) {
      en.alertFrames--;
      if (en.alertFrames === 0) en.state = 'patrol';
    }

    if (en.state === 'patrol') {
      const pt = en.patrol[en.patrolIdx];
      const ex = pt.x - en.x, ey = pt.y - en.y;
      const ed = Math.hypot(ex, ey);
      if (ed < 4) {
        en.patrolIdx = (en.patrolIdx + 1) % en.patrol.length;
      } else {
        slideMove(en, (ex / ed) * ENEMY_SPEED, (ey / ed) * ENEMY_SPEED);
        en.angle = Math.atan2(ey, ex);
      }
    }

    // Enemy bullets → check player hit
    updateBullets(en.bullets, b => {
      if (dst(b.x, b.y, player.x, player.y) < PLAYER_R + BULLET_R) {
        player.hp -= ENEMY_DMG;
        refreshHUD();
        if (player.hp <= 0) { player.hp = 0; showOverlay(false); }
        return true;
      }
      return false;
    });
  }

  // Win condition
  if (enemies.every(e => e.dead)) showOverlay(true);
}

// ── Draw ───────────────────────────────────────────────────────────────────
function drawGrid() {
  ctx.strokeStyle = '#1f1f1f';
  ctx.lineWidth   = 0.5;
  for (let x = 0; x <= canvas.width; x += TILE) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
  }
  for (let y = 0; y <= canvas.height; y += TILE) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
  }
}

function drawWalls() {
  for (const w of walls) {
    // Base fill
    ctx.fillStyle = '#3d3d3d';
    ctx.fillRect(w.x, w.y, w.w, w.h);
    // Top bevel
    ctx.fillStyle = '#525252';
    ctx.fillRect(w.x, w.y, w.w, 3);
    // Left bevel
    ctx.fillStyle = '#4a4a4a';
    ctx.fillRect(w.x, w.y, 3, w.h);
    // Subtle outline
    ctx.strokeStyle = '#2a2a2a';
    ctx.lineWidth   = 1;
    ctx.strokeRect(w.x + 0.5, w.y + 0.5, w.w - 1, w.h - 1);
  }
}

// Draw a unit (circle + direction barrel)
function drawUnit(x, y, r, bodyColor, angle) {
  ctx.save();
  ctx.translate(x, y);

  // Drop shadow
  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.fillStyle   = '#000';
  ctx.beginPath();
  ctx.ellipse(3, 5, r, r * 0.55, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Body
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Rim
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth   = 1.5;
  ctx.stroke();

  // Direction barrel
  ctx.rotate(angle);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(r - 3, -2.5, r - 1, 5);

  ctx.restore();
}

function drawBulletArray(bullets, color, glowColor) {
  for (const b of bullets) {
    // Glow
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle   = glowColor;
    ctx.beginPath();
    ctx.arc(b.x, b.y, BULLET_R + 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Core
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, BULLET_R, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawEnemyHPBar(en) {
  const bw = 28, bh = 4;
  const bx = en.x - bw / 2;
  const by = en.y - en.r - 10;
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = '#e53935';
  ctx.fillRect(bx, by, bw * (en.hp / ENEMY_HP), bh);
}

function drawSightIndicator(en) {
  // Red alert ring around enemy when they see the player
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.fillStyle   = '#ff1744';
  ctx.beginPath();
  ctx.arc(en.x, en.y, en.r + 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCrosshair(moving) {
  const x   = mouseX, y = mouseY;
  const gap  = moving ? 16 : 8;
  const arm  = 10;

  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth   = 1.5;
  ctx.lineCap     = 'round';
  ctx.beginPath();
  ctx.moveTo(x - gap - arm, y); ctx.lineTo(x - gap, y);
  ctx.moveTo(x + gap,       y); ctx.lineTo(x + gap + arm, y);
  ctx.moveTo(x, y - gap - arm); ctx.lineTo(x, y - gap);
  ctx.moveTo(x, y + gap);       ctx.lineTo(x, y + gap + arm);
  ctx.stroke();

  // Center dot
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(x, y, 1.5, 0, Math.PI * 2);
  ctx.fill();
}

function draw() {
  // Background
  ctx.fillStyle = '#161616';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  drawGrid();
  drawWalls();

  // Bullets
  drawBulletArray(playerBullets, '#ffe033', '#ffd54f');
  for (const en of enemies) {
    drawBulletArray(en.bullets, '#ff7043', '#ff5722');
  }

  // Player
  drawUnit(player.x, player.y, player.r, '#1e88e5', player.angle);

  // Enemies
  for (const en of enemies) {
    if (en.dead) continue;
    if (en.canSee || en.alertFrames > 0) drawSightIndicator(en);
    const col = en.canSee ? '#ef5350' : '#b71c1c';
    drawUnit(en.x, en.y, en.r, col, en.angle);
    drawEnemyHPBar(en);
  }

  // Crosshair on top
  const moving = keys['w'] || keys['a'] || keys['s'] || keys['d'];
  drawCrosshair(moving);
}

// ── Game loop ──────────────────────────────────────────────────────────────
function loop(now) {
  update(now);
  draw();
  requestAnimationFrame(loop);
}

refreshHUD();
requestAnimationFrame(loop);
