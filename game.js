'use strict';

/* ============================================================
   Ringflug - Spiellogik
   ------------------------------------------------------------
   Ein kleines Geschicklichkeitsspiel: Objekte kommen aus der
   Tiefe auf dich zu und werden immer groesser. Du steuerst eine
   Spielfigur und musst

     - Ringe   : mittig hindurchfliegen (verschieden gross,
                 kleine Ringe sind schwerer zu treffen),
     - Muenzen : einsammeln (schalten im Shop Figuren frei),
     - Hindernisse : ausweichen (Beruehrung kostet ein Leben).

   Genutztes HTML5-Feature:
     DeviceOrientation API (Neigungssensor des Handys) zur
     Steuerung. Als Rueckfalloption am Laptop gibt es Maus- und
     Tastatursteuerung. Gezeichnet wird mit der Canvas-API,
     Bestwerte, Muenzen und freigeschaltete Figuren liegen im
     localStorage.

   Zwei Modi:
     - "survival"   (Durchhalten): drei Leben, wird mit der Zeit
                    schneller, Punktzahl ist die ueberlebte Zeit.
     - "timeattack" (Zeitdruck): 60 Sekunden, zaehle die Ringe.
   ============================================================ */


/* ============================================================
   1. Canvas einrichten
   ============================================================ */
const PI = Math.PI;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let W = 0, H = 0;             // Breite/Hoehe in CSS-Pixeln
let cx = 0, cy = 0;          // Bildschirmmitte
let dpr = 1;                 // Pixeldichte (fuer scharfe Darstellung)
let marginX = 0, marginY = 0; // maximaler Bewegungsraum der Figur
let ringMaxR = 0;            // Bezugsgroesse fuer die Objekte

// Passt die Zeichenflaeche an die Fenstergroesse an (responsive).
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cx = W / 2;
  cy = H / 2;
  marginX = W * 0.48;
  marginY = H * 0.46;
  ringMaxR = Math.min(W, H) * 0.28;
}
window.addEventListener('resize', resize);
resize();


/* ============================================================
   2. Konstanten und Bilder
   ============================================================ */
const TILT_RANGE = 20;       // Grad Neigung fuer vollen Ausschlag
const State = { MENU: 'menu', COUNTDOWN: 'countdown', PLAYING: 'playing', OVER: 'over' };
const RING_SIZES = [0.6, 0.85, 1.1, 1.4]; // verschiedene Ringgroessen

// Die zwei gezeichneten Ringe (mint + gruen) werden als Bilder geladen.
const ringImg = { mint: new Image(), green: new Image() };
ringImg.mint.src = 'ring-mint.png';
ringImg.green.src = 'ring-green.png';


/* ============================================================
   3. DOM-Elemente
   ============================================================ */
const menu = document.getElementById('menu');
const gameover = document.getElementById('gameover');
const shop = document.getElementById('shop');
const hud = document.getElementById('hud');
const comboEl = document.getElementById('combo');
const hudCoins = document.getElementById('hud-coins');
const hudLeftLabel = document.getElementById('hud-left-label');
const hudLeftValue = document.getElementById('hud-left-value');
const hudRightLabel = document.getElementById('hud-right-label');
const hudRightValue = document.getElementById('hud-right-value');


/* ============================================================
   4. Spielzustand
   ============================================================ */
let state = State.MENU;
let mode = 'survival';

let things = [];             // aktive Objekte (Ringe, Muenzen, Hindernisse)
let particles = [];          // Funken
let pops = [];               // aufgehende Lichtringe bei Treffer

let player = { nx: 0, ny: 0, tnx: 0, tny: 0 }; // Position und Ziel, jeweils -1..1

let score = 0, hits = 0, lives = 3, combo = 0;
let elapsed = 0;             // verstrichene Spielzeit
let timeLeft = 60;           // Restzeit im Zeitdruck-Modus
let spawnTimer = 0;          // bis zum naechsten Objekt
let countdown = 0;           // 3-2-1-Los
let dim = 0;                 // kurzes Abdunkeln bei Verfehlen
let dimColor = '70,95,175';  // Farbe des Abdunkelns (blau oder rot)
let comboFade = 0;           // Einblendung der Combo-Anzeige
let time = 0;                // Gesamtlaufzeit (fuer Animationen)
let ringCount = 0;           // zaehlt Ringe, um die Farbe abzuwechseln

// Eingabe per Neigung
let useTilt = false;
let neutralBeta = null, neutralGamma = null;


/* ============================================================
   5. Hilfsfunktionen und Speicher (localStorage)
   ============================================================ */
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

// Kurzes Vibrieren (Android/Chrome). iOS Safari unterstuetzt das nicht,
// dort passiert einfach nichts.
function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

function loadNum(key) { try { return parseFloat(localStorage.getItem(key)) || 0; } catch (e) { return 0; } }
function saveNum(key, v) { try { localStorage.setItem(key, String(v)); } catch (e) {} }
function loadJSON(key, def) { try { return JSON.parse(localStorage.getItem(key)) || def; } catch (e) { return def; } }
function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }

let bestSurvival = loadNum('ringflug_survival');
let bestTimeattack = loadNum('ringflug_timeattack');
let coins = loadNum('ringflug_coins');              // gesammelte Muenzen (dauerhaft)
let unlocked = loadJSON('ringflug_unlocked', ['plane']); // freigeschaltete Figuren
let selectedChar = localStorage.getItem('ringflug_char') || 'plane';
if (!unlocked.includes(selectedChar)) selectedChar = 'plane';

// Perspektiv-Ausblendung, wenn ein Objekt riesig geworden ist.
function fadeFactor(R) {
  const diag = Math.hypot(W, H);
  const fs = diag * 0.55, fe = diag * 0.95;
  return R > fs ? Math.max(0, 1 - (R - fs) / (fe - fs)) : 1;
}


/* ============================================================
   6. Eingabe (Neigung, Maus, Finger, Tastatur)
   ============================================================ */
function onOrientation(e) {
  if (e.beta === null || e.gamma === null) return;
  useTilt = true;
  if (neutralBeta === null) { neutralBeta = e.beta; neutralGamma = e.gamma; }

  let dg = e.gamma - neutralGamma;  // links/rechts
  let db = e.beta - neutralBeta;    // vor/zurueck

  const dz = 2;                     // kleine Totzone gegen Zittern
  dg = Math.abs(dg) < dz ? 0 : dg - Math.sign(dg) * dz;
  db = Math.abs(db) < dz ? 0 : db - Math.sign(db) * dz;

  player.tnx = clamp(dg / TILT_RANGE, -1, 1);
  player.tny = clamp(db / TILT_RANGE, -1, 1);
}
async function requestTilt() {
  if (typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { if (await DeviceOrientationEvent.requestPermission() === 'granted') enableTilt(); }
    catch (e) {}
  } else if (window.DeviceOrientationEvent) {
    enableTilt();
  }
}
function enableTilt() {
  neutralBeta = null;
  neutralGamma = null;
  window.addEventListener('deviceorientation', onOrientation);
}

function onPointer(e) {
  if (useTilt) return;
  const r = canvas.getBoundingClientRect();
  player.tnx = clamp((e.clientX - r.left - r.width / 2) / marginX, -1, 1);
  player.tny = clamp((e.clientY - r.top - r.height / 2) / marginY, -1, 1);
}
canvas.addEventListener('pointermove', onPointer);
canvas.addEventListener('pointerdown', onPointer);
canvas.addEventListener('click', () => { if (useTilt) { neutralBeta = null; neutralGamma = null; } });

const keys = {};
window.addEventListener('keydown', e => { keys[e.key] = true; });
window.addEventListener('keyup', e => { keys[e.key] = false; });


/* ============================================================
   7. Figuren (Charaktere)
   Jede draw-Funktion zeichnet die Figur zentriert um (0,0) auf
   den uebergebenen Kontext g. Preis in Muenzen.
   ============================================================ */
function drawPlane(g) {
  g.shadowColor = 'rgba(40,60,120,0.3)'; g.shadowBlur = 8; g.shadowOffsetY = 3;
  g.fillStyle = '#ffffff';
  g.beginPath(); g.moveTo(0, -16); g.lineTo(-14, 13); g.lineTo(0, 7); g.closePath(); g.fill();
  g.shadowBlur = 0; g.shadowOffsetY = 0;
  g.fillStyle = '#d6deec';
  g.beginPath(); g.moveTo(0, -16); g.lineTo(14, 13); g.lineTo(0, 7); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(110,125,160,0.85)'; g.lineWidth = 1.3;
  g.beginPath(); g.moveTo(0, -16); g.lineTo(0, 9); g.stroke();
  g.strokeStyle = 'rgba(110,125,160,0.55)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, -16); g.lineTo(-14, 13); g.lineTo(0, 7); g.lineTo(14, 13); g.closePath(); g.stroke();
}
function drawBird(g) {
  g.fillStyle = '#78c0f0';
  g.beginPath(); g.ellipse(-10, 0, 8, 5, -0.4, 0, PI * 2); g.fill();   // Fluegel
  g.fillStyle = '#9ad2f7';
  g.beginPath(); g.arc(0, 0, 13, 0, PI * 2); g.fill();                  // Koerper
  g.fillStyle = '#eaf6ff';
  g.beginPath(); g.arc(2, 4, 7, 0, PI * 2); g.fill();                   // Bauch
  g.fillStyle = '#ffb14e';
  g.beginPath(); g.moveTo(12, -1); g.lineTo(19, 2); g.lineTo(12, 5); g.closePath(); g.fill(); // Schnabel
  g.fillStyle = '#33404f';
  g.beginPath(); g.arc(6, -3, 2, 0, PI * 2); g.fill();                  // Auge
}
function drawCloudChar(g) {
  g.fillStyle = '#ffffff';
  const blobs = [[0, 2, 11], [10, 4, 8], [-10, 4, 8], [4, -6, 8], [-5, -5, 7]];
  for (const b of blobs) { g.beginPath(); g.arc(b[0], b[1], b[2], 0, PI * 2); g.fill(); }
  g.fillStyle = '#5a6b8c';
  g.beginPath(); g.arc(-4, 2, 1.6, 0, PI * 2); g.fill();
  g.beginPath(); g.arc(5, 2, 1.6, 0, PI * 2); g.fill();
  g.strokeStyle = '#5a6b8c'; g.lineWidth = 1.4; g.lineCap = 'round';
  g.beginPath(); g.arc(0, 4, 3, 0.15 * PI, 0.85 * PI); g.stroke();
}
function drawStarChar(g) {
  g.fillStyle = '#ffd45e'; g.strokeStyle = '#f0a93a'; g.lineWidth = 1.5;
  g.beginPath();
  const spikes = 5, outer = 16, inner = 7;
  for (let i = 0; i < spikes * 2; i++) {
    const r = (i % 2 === 0) ? outer : inner;
    const a = -PI / 2 + i * PI / spikes;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
  }
  g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#8a5a1e';
  g.beginPath(); g.arc(-4, -1, 1.6, 0, PI * 2); g.fill();
  g.beginPath(); g.arc(4, -1, 1.6, 0, PI * 2); g.fill();
  g.strokeStyle = '#8a5a1e'; g.lineWidth = 1.3; g.lineCap = 'round';
  g.beginPath(); g.arc(0, 2, 3, 0.1 * PI, 0.9 * PI); g.stroke();
}
function drawRocket(g) {
  const flame = 6 + Math.sin(time * 20) * 3;
  g.fillStyle = '#ffb24a';
  g.beginPath(); g.moveTo(-4, 11); g.lineTo(0, 11 + flame); g.lineTo(4, 11); g.closePath(); g.fill();
  g.fillStyle = '#f2f4f8';
  g.beginPath(); g.moveTo(0, -18); g.quadraticCurveTo(9, -6, 8, 9); g.lineTo(-8, 9); g.quadraticCurveTo(-9, -6, 0, -18); g.closePath(); g.fill();
  g.fillStyle = '#ff6b6b';
  g.beginPath(); g.moveTo(-8, 9); g.lineTo(-13, 15); g.lineTo(-8, 2); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(8, 9); g.lineTo(13, 15); g.lineTo(8, 2); g.closePath(); g.fill();
  g.fillStyle = '#6fb5e8';
  g.beginPath(); g.arc(0, -4, 4, 0, PI * 2); g.fill();
  g.strokeStyle = '#cdd6e3'; g.lineWidth = 1;
  g.beginPath(); g.arc(0, -4, 4, 0, PI * 2); g.stroke();
}

const CHARACTERS = [
  { id: 'plane',  name: 'Papierflieger', price: 0,  draw: drawPlane },
  { id: 'bird',   name: 'Voegelchen',    price: 10, draw: drawBird },
  { id: 'cloud',  name: 'Woelkchen',     price: 15, draw: drawCloudChar },
  { id: 'star',   name: 'Stern',         price: 25, draw: drawStarChar },
  { id: 'rocket', name: 'Rakete',        price: 40, draw: drawRocket }
];
function charById(id) { return CHARACTERS.find(c => c.id === id) || CHARACTERS[0]; }


/* ============================================================
   8. Spielablauf
   ============================================================ */
function startGame(selectedMode) {
  mode = selectedMode;
  things = [];
  particles = [];
  pops = [];
  ringCount = 0;
  player = { nx: 0, ny: 0, tnx: 0, tny: 0 };
  neutralBeta = null;
  neutralGamma = null;
  score = 0; hits = 0; lives = 3; combo = 0;
  elapsed = 0; timeLeft = 60; spawnTimer = 0; countdown = 3; dim = 0;
  state = State.COUNTDOWN;
  menu.classList.add('hidden');
  gameover.classList.add('hidden');
  shop.classList.add('hidden');
  hud.classList.add('active');
}

// Wie oft kommt welches Objekt? Hindernisse werden im Durchhalten-Modus
// mit der Zeit haeufiger.
function spawnThing() {
  const roll = Math.random();
  const obstChance = (mode === 'survival') ? Math.min(0.22, 0.08 + elapsed * 0.0025) : 0.14;
  let type;
  if (roll < 0.20) type = 'coin';
  else if (roll < 0.20 + obstChance) type = 'obstacle';
  else type = 'ring';

  let sizeMul, hue = null, nx, ny;
  if (type === 'ring') {
    sizeMul = RING_SIZES[Math.floor(Math.random() * RING_SIZES.length)];
    hue = (ringCount % 2 === 0) ? 'mint' : 'green';
    ringCount++;
    nx = (Math.random() * 2 - 1) * 0.7;
    ny = (Math.random() * 2 - 1) * 0.7;
  } else if (type === 'obstacle') {
    sizeMul = 0.45 + Math.random() * 0.25;
    // Hindernisse koennen ueberall auftauchen, auch direkt neben Ringen.
    nx = (Math.random() * 2 - 1) * 0.7;
    ny = (Math.random() * 2 - 1) * 0.7;
  } else { // coin (noch kleiner)
    sizeMul = 0.14 + Math.random() * 0.06;
    nx = (Math.random() * 2 - 1) * 0.7;
    ny = (Math.random() * 2 - 1) * 0.7;
  }

  things.push({
    type, nx, ny,
    d: 1,
    R: ringMaxR * sizeMul * 0.25,
    scored: false,
    hue, sizeMul,
    rot: Math.random() * PI * 2,
    rotV: (Math.random() < 0.5 ? -1 : 1) * (0.1 + Math.random() * 0.2)
  });
}

function currentRate() {
  return mode === 'survival' ? 0.34 + elapsed * 0.005 : 0.4;
}
function currentSpawnInterval() {
  return mode === 'survival' ? Math.max(0.8, 1.5 - elapsed * 0.012) : 1.3;
}

// --- Auswertungen pro Objekttyp ---
function resolveRing(e, success) {
  if (success) {
    combo++;
    hits++;
    score = (mode === 'survival') ? elapsed : hits;
    spawnBurst(e, 'ring');
    if (combo >= 2) { comboEl.textContent = combo + 'x'; comboFade = 0.8; }
  } else {
    combo = 0;
    spawnBurst(e, 'miss');
    dim = 0.3; dimColor = '70,95,175';
    if (mode === 'survival') { lives--; vibrate(200); if (lives <= 0) endGame(); }
  }
}
function hitObstacle(e) {
  combo = 0;
  spawnBurst(e, 'obstacle');
  dim = 0.45; dimColor = '200,60,60';   // roter Warnblitz
  if (mode === 'survival') {
    lives--;
    vibrate(200);
    if (lives <= 0) endGame();
  } else {
    timeLeft = Math.max(0, timeLeft - 3); // Zeitstrafe im Zeitdruck
  }
}
function collectCoin(e) {
  coins++;
  saveNum('ringflug_coins', coins);
  spawnBurst(e, 'coin');
}

function endGame() {
  state = State.OVER;
  hud.classList.remove('active');

  let finalScore, label, isRecord = false;
  if (mode === 'survival') {
    finalScore = elapsed.toFixed(1) + ' s';
    label = 'durchgehalten';
    if (elapsed > bestSurvival) { bestSurvival = elapsed; saveNum('ringflug_survival', elapsed); isRecord = true; }
  } else {
    finalScore = hits;
    label = hits === 1 ? 'Ring getroffen' : 'Ringe getroffen';
    if (hits > bestTimeattack) { bestTimeattack = hits; saveNum('ringflug_timeattack', hits); isRecord = true; }
  }

  document.getElementById('result-score').textContent = finalScore;
  document.getElementById('result-label').textContent = label;
  document.getElementById('new-record').style.display = isRecord ? 'block' : 'none';
  updateBestDisplay();
  updateMenuCoins();
  gameover.classList.remove('hidden');
}

function updateBestDisplay() {
  document.getElementById('best-survival').textContent = bestSurvival.toFixed(1) + ' s';
  document.getElementById('best-timeattack').textContent = bestTimeattack + ' Ringe';
}
function updateMenuCoins() {
  document.getElementById('menu-coins').textContent = coins;
}
function updateHud() {
  hudCoins.textContent = coins;
  if (mode === 'survival') {
    hudLeftLabel.textContent = 'ZEIT';
    hudLeftValue.textContent = elapsed.toFixed(1) + ' s';
    hudRightLabel.textContent = 'LEBEN';
    hudRightValue.textContent = '♥'.repeat(Math.max(0, lives)) || '–';
    hudRightValue.style.color = '#e5384e';   // Herzen rot
  } else {
    hudLeftLabel.textContent = 'RINGE';
    hudLeftValue.textContent = hits;
    hudRightLabel.textContent = 'ZEIT';
    hudRightValue.textContent = Math.ceil(timeLeft) + ' s';
    hudRightValue.style.color = '';          // Zeit in Standardfarbe
  }
}


/* ============================================================
   9. Effekte (Funken und Lichtringe)
   ============================================================ */
function spawnBurst(e, kind) {
  const sx = cx + e.nx * marginX;
  const sy = cy + e.ny * marginY;

  if (kind === 'ring') {
    pops.push({ x: sx, y: sy, life: 0.55, max: 0.55, color: '170,245,225' });
    const cols = ['150,240,220', '200,255,240', '255,236,170'];
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * PI * 2, sp = 80 + Math.random() * 200;
      particles.push({ x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
        life: 0.8, max: 0.8, color: cols[i % cols.length], star: Math.random() < 0.5, grav: 70 });
    }
  } else if (kind === 'coin') {
    pops.push({ x: sx, y: sy, life: 0.4, max: 0.4, color: '255,210,90' });
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * PI * 2, sp = 60 + Math.random() * 120;
      particles.push({ x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30,
        life: 0.6, max: 0.6, color: '255,210,90', star: Math.random() < 0.6, grav: 60 });
    }
  } else if (kind === 'obstacle') {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * PI * 2, sp = 70 + Math.random() * 150;
      particles.push({ x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.6, max: 0.6, color: '255,90,90', star: false, grav: 40 });
    }
  } else { // miss
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * PI * 2, sp = 40 + Math.random() * 70;
      particles.push({ x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.5, max: 0.5, color: '150,170,130', star: false, grav: 20 });
    }
  }
}


/* ============================================================
   10. Zeichnen
   ============================================================ */
function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#7f98e6');
  g.addColorStop(0.5, '#6681dd');
  g.addColorStop(1, '#5070cf');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// Ein Ring (dein gezeichnetes Bild), der auf dich zu waechst.
function drawRing(e) {
  const img = ringImg[e.hue];
  const sx = cx + e.nx * marginX, sy = cy + e.ny * marginY;
  const R = e.R || 0;
  const size = R * 2.1;
  const catchR = ringMaxR * e.sizeMul;

  let alpha = Math.min(1, 0.4 + (R / catchR) * 0.6) * fadeFactor(R);
  if (size < 2 || alpha <= 0 || !img.complete || !img.naturalWidth) return;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(e.rot + time * e.rotV);
  ctx.globalAlpha = alpha;
  ctx.shadowColor = e.hue === 'green' ? 'rgba(90,220,110,0.6)' : 'rgba(130,240,230,0.7)';
  ctx.shadowBlur = Math.min(16, R * 0.06);
  ctx.drawImage(img, -size / 2, -size / 2, size, size);
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Ein Hindernis: stachelige dunkle Kugel mit rotem Schimmer.
function drawObstacle(e) {
  const R = e.R || 0;
  if (R < 2) return;
  const catchR = ringMaxR * e.sizeMul;
  const sx = cx + e.nx * marginX, sy = cy + e.ny * marginY;

  // Deckkraft: waechst gerade heran und blendet aus, sobald es etwa den
  // halben Bildschirm fuellt. So verdeckt es nie die ganze Sicht und fliegt
  // auch nicht unnatuerlich zur Seite.
  const half = Math.min(W, H) * 0.5;
  let alpha = Math.min(1, 0.4 + (R / catchR) * 0.6);
  const fs = half * 0.7;
  if (R > fs) alpha *= Math.max(0, 1 - (R - fs) / (half - fs));
  if (alpha <= 0) return;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(e.rot + time * e.rotV);
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(255,70,70,0.6)';
  ctx.shadowBlur = Math.min(18, R * 0.12);
  ctx.fillStyle = '#394a63';
  const spikes = 10;
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const rr = (i % 2 === 0) ? R : R * 0.62;
    const a = i * PI / spikes;
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#2a3850';
  ctx.beginPath(); ctx.arc(0, 0, R * 0.45, 0, PI * 2); ctx.fill();
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Eine Muenze: goldene Scheibe, die auf dich zu waechst.
function drawCoin(e) {
  const sx = cx + e.nx * marginX, sy = cy + e.ny * marginY;
  const R = e.R || 0;
  if (R < 2) return;
  const alpha = Math.min(1, 0.5 + (R / (ringMaxR * e.sizeMul)) * 0.5) * fadeFactor(R);
  if (alpha <= 0) return;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(255,210,90,0.7)';
  ctx.shadowBlur = Math.min(16, R * 0.2);
  const grad = ctx.createRadialGradient(-R * 0.3, -R * 0.3, R * 0.1, 0, 0, R);
  grad.addColorStop(0, '#ffe79a');
  grad.addColorStop(1, '#f3b63a');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(0, 0, R, 0, PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#d99a2a'; ctx.lineWidth = Math.max(1, R * 0.1);
  ctx.beginPath(); ctx.arc(0, 0, R * 0.72, 0, PI * 2); ctx.stroke();
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Waehlt die passende Zeichenfunktion je Objekttyp.
function drawThing(e) {
  if (e.type === 'ring') drawRing(e);
  else if (e.type === 'obstacle') drawObstacle(e);
  else drawCoin(e);
}

// Die Spielfigur (die im Shop gewaehlte).
function drawPlayer() {
  const sx = cx + player.nx * marginX, sy = cy + player.ny * marginY;
  const bank = clamp((player.tnx - player.nx) * 1.4, -0.4, 0.4);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(bank);
  ctx.scale(1.25, 1.25);
  charById(selectedChar).draw(ctx);
  ctx.restore();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
}

function drawPops() {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of pops) {
    const t = 1 - p.life / p.max;
    const r = ringMaxR * (0.6 + t * 1.4);
    ctx.globalAlpha = (1 - t) * 0.8;
    ctx.strokeStyle = `rgba(${p.color || '170,245,225'},1)`;
    ctx.lineWidth = 3 * (1 - t) + 1;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, PI * 2); ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawParticles() {
  for (const pt of particles) {
    const a = pt.life / pt.max;
    ctx.fillStyle = `rgba(${pt.color},${a})`;
    if (pt.star) drawStar(pt.x, pt.y, 3 * a + 1.5);
    else { ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.5 * a + 1, 0, PI * 2); ctx.fill(); }
  }
}
function drawStar(x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI * 2;
    ctx.lineTo(Math.cos(a) * s, Math.sin(a) * s);
    ctx.lineTo(Math.cos(a + PI / 4) * s * 0.4, Math.sin(a + PI / 4) * s * 0.4);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}


/* ============================================================
   11. Hauptschleife
   ============================================================ */
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

function update(dt) {
  // Tastatursteuerung (nur ohne Neigung)
  if (!useTilt) {
    const s = dt * 2.5;
    if (keys['ArrowLeft'])  player.tnx = clamp(player.tnx - s, -1, 1);
    if (keys['ArrowRight']) player.tnx = clamp(player.tnx + s, -1, 1);
    if (keys['ArrowUp'])    player.tny = clamp(player.tny - s, -1, 1);
    if (keys['ArrowDown'])  player.tny = clamp(player.tny + s, -1, 1);
  }

  // Figur weich zur Zielposition fuehren
  const k = Math.min(1, dt * 12);
  player.nx += (player.tnx - player.nx) * k;
  player.ny += (player.tny - player.ny) * k;

  // Funken und Lichtringe altern lassen
  for (const pt of particles) {
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    pt.vx *= 0.94; pt.vy = pt.vy * 0.94 + pt.grav * dt;
    pt.life -= dt;
  }
  particles = particles.filter(p => p.life > 0);
  for (const p of pops) p.life -= dt;
  pops = pops.filter(p => p.life > 0);

  if (comboFade > 0) comboFade -= dt;
  if (dim > 0) dim -= dt * 1.2;

  if (state === State.COUNTDOWN) {
    countdown -= dt;
    if (countdown <= 0) { state = State.PLAYING; last = performance.now(); }
    return;
  }
  if (state !== State.PLAYING) return;

  elapsed += dt;
  if (mode === 'survival') score = elapsed;
  if (mode === 'timeattack') {
    timeLeft -= dt;
    if (timeLeft <= 0) { timeLeft = 0; endGame(); return; }
  }

  spawnTimer -= dt;
  if (spawnTimer <= 0) { spawnThing(); spawnTimer = currentSpawnInterval(); }

  // Objekte wachsen lassen und auswerten
  const diag = Math.hypot(W, H);
  const px = cx + player.nx * marginX;
  const py = cy + player.ny * marginY;
  for (const e of things) {
    const sx = cx + e.nx * marginX;
    const sy = cy + e.ny * marginY;
    const farR = Math.max(sx, W - sx, sy, H - sy);

    e.d -= currentRate() * dt;
    if (e.d < 0.012) e.d = 0.012;
    e.R = (ringMaxR * e.sizeMul * 0.25) / e.d;

    // Hindernisse verschwinden, sobald sie etwa den halben Bildschirm fuellen
    if (e.type === 'obstacle' && e.R > Math.min(W, H) * 0.55) e.remove = true;

    if (e.scored) continue;
    const dist = Math.hypot(sx - px, sy - py);

    if (e.type === 'ring') {
      // kleine Ringe -> kleineres decR -> engere Trefferzone -> schwerer
      const decR = Math.min(farR, ringMaxR * e.sizeMul * 1.4);
      if (e.R >= decR) { e.scored = true; resolveRing(e, dist <= decR * 0.55); }
    } else if (e.type === 'obstacle') {
      // spaeter (groesser) auswerten -> du musst laenger ausweichen
      const decR = Math.min(farR, ringMaxR * e.sizeMul * 1.5);
      if (e.R >= decR) { e.scored = true; if (dist <= decR * 0.6) hitObstacle(e); }
    } else { // coin: waechst heran wie ein Ring, verschwindet aber am Entscheidungspunkt
      const decR = Math.min(farR, ringMaxR * e.sizeMul * 1.6);
      if (e.R >= decR) {
        e.scored = true;
        e.remove = true;                 // Muenze waechst nicht weiter, sie verschwindet hier
        if (dist <= ringMaxR * 0.30) collectCoin(e); // fester, grosszuegiger Einsammelradius
      }
    }
  }
  // eingesammelte Muenzen und zu gross gewordene Objekte entfernen
  things = things.filter(e => !e.remove && e.R < diag * 1.0);

  updateHud();
}

function render() {
  drawBackground();

  // Objekte von klein (hinten) nach gross (vorne) zeichnen
  things.sort((a, b) => a.R - b.R);
  for (const e of things) drawThing(e);
  ctx.shadowBlur = 0;

  drawPops();
  drawParticles();
  if (state === State.PLAYING || state === State.COUNTDOWN) drawPlayer();

  if (dim > 0) {
    ctx.fillStyle = `rgba(${dimColor},${Math.max(0, dim) * 0.45})`;
    ctx.fillRect(0, 0, W, H);
  }

  if (state === State.COUNTDOWN) {
    ctx.fillStyle = 'rgba(255,244,210,0.95)';
    ctx.font = "800 90px 'Baloo 2', system-ui, sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 12;
    const n = Math.ceil(countdown);
    ctx.fillText(n > 0 ? n : 'Los!', cx, cy - 70);
    ctx.shadowBlur = 0;
  }

  comboEl.style.opacity = comboFade > 0 ? Math.min(1, comboFade * 2) : 0;
}


/* ============================================================
   12. Shop (Figuren kaufen und auswaehlen)
   ============================================================ */
const shopGrid = document.getElementById('shop-grid');

function renderShop() {
  document.getElementById('shop-coins').textContent = coins;
  shopGrid.innerHTML = '';

  for (const c of CHARACTERS) {
    const card = document.createElement('div');
    card.className = 'char-card';

    // kleine Vorschau der Figur
    const prev = document.createElement('canvas');
    prev.width = 72; prev.height = 72;
    prev.className = 'char-prev';
    const g = prev.getContext('2d');
    g.save(); g.translate(36, 38); g.scale(1.3, 1.3); c.draw(g); g.restore();
    card.appendChild(prev);

    const name = document.createElement('div');
    name.className = 'char-name';
    name.textContent = c.name;
    card.appendChild(name);

    const btn = document.createElement('button');
    btn.className = 'char-btn';
    const owned = unlocked.includes(c.id);

    if (c.id === selectedChar) {
      btn.textContent = 'Ausgewählt';
      btn.disabled = true;
      card.classList.add('selected');
    } else if (owned) {
      btn.textContent = 'Auswählen';
      btn.onclick = () => { selectedChar = c.id; localStorage.setItem('ringflug_char', c.id); renderShop(); };
    } else {
      btn.textContent = 'Kaufen (' + c.price + ')';
      btn.disabled = coins < c.price;
      btn.onclick = () => {
        if (coins < c.price) return;
        coins -= c.price;
        saveNum('ringflug_coins', coins);
        unlocked.push(c.id);
        saveJSON('ringflug_unlocked', unlocked);
        selectedChar = c.id;
        localStorage.setItem('ringflug_char', c.id);
        updateMenuCoins();
        renderShop();
      };
    }
    card.appendChild(btn);
    shopGrid.appendChild(card);
  }
}


/* ============================================================
   13. Menue verknuepfen und starten
   ============================================================ */
document.getElementById('control-hint').textContent =
  (typeof DeviceOrientationEvent !== 'undefined')
    ? 'Auf dem Handy mit Neigung, sonst mit Maus oder Finger. Tippen kalibriert die Neigung neu.'
    : 'Steuerung mit der Maus oder den Pfeiltasten.';

updateBestDisplay();
updateMenuCoins();
hudCoins.textContent = coins;

// Modus-Buttons: erst Sensor-Erlaubnis anfragen, dann starten.
document.querySelectorAll('[data-mode]').forEach(btn => {
  btn.addEventListener('click', async () => {
    await requestTilt();
    startGame(btn.dataset.mode);
  });
});

// Shop oeffnen/schliessen
document.getElementById('open-shop').addEventListener('click', () => {
  renderShop();
  menu.classList.add('hidden');
  shop.classList.remove('hidden');
});
document.getElementById('close-shop').addEventListener('click', () => {
  shop.classList.add('hidden');
  menu.classList.remove('hidden');
});

// Game-Over-Buttons
document.getElementById('retry').addEventListener('click', () => startGame(mode));
document.getElementById('to-menu').addEventListener('click', () => {
  state = State.MENU;
  gameover.classList.add('hidden');
  updateMenuCoins();
  menu.classList.remove('hidden');
});

// los geht's
requestAnimationFrame(loop);
