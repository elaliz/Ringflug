'use strict';

/* ============================================================
   Ringflug - Spiellogik
   ------------------------------------------------------------
   Ein kleines Geschicklichkeitsspiel: Ringe kommen aus der Tiefe
   auf dich zu und werden immer groesser. Du steuerst einen
   Papierflieger und musst mittig im Ring sein, wenn er dich
   erreicht, dann fliegst du hindurch.

   Genutztes HTML5-Feature:
     DeviceOrientation API (Neigungssensor des Handys) zur
     Steuerung. Als Rueckfalloption am Laptop gibt es Maus- und
     Tastatursteuerung. Gezeichnet wird alles mit der Canvas-API,
     Bestwerte liegen im localStorage.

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

let W = 0, H = 0;            // Breite/Hoehe in CSS-Pixeln
let cx = 0, cy = 0;         // Bildschirmmitte
let dpr = 1;                // Pixeldichte (fuer scharfe Darstellung)
let marginX = 0, marginY = 0; // maximaler Bewegungsraum des Fliegers
let ringMaxR = 0;           // Bezugsgroesse fuer die Ringe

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
  marginX = W * 0.48;              // so weit darf der Flieger nach links/rechts
  marginY = H * 0.46;              // und nach oben/unten
  ringMaxR = Math.min(W, H) * 0.28; // Grundgroesse der Ringe
}
window.addEventListener('resize', resize);
resize();


/* ============================================================
   2. Konstanten und Bilder
   ============================================================ */
const TILT_RANGE = 20;      // Grad Neigung fuer vollen Ausschlag
const State = { MENU: 'menu', COUNTDOWN: 'countdown', PLAYING: 'playing', OVER: 'over' };

// Die zwei gezeichneten Ringe (mint + gruen) werden als Bilder geladen.
const ringImg = { mint: new Image(), green: new Image() };
ringImg.mint.src = 'ring-mint.png';
ringImg.green.src = 'ring-green.png';


/* ============================================================
   3. DOM-Elemente (Menue, HUD)
   ============================================================ */
const menu = document.getElementById('menu');
const gameover = document.getElementById('gameover');
const hud = document.getElementById('hud');
const comboEl = document.getElementById('combo');
const hudLeftLabel = document.getElementById('hud-left-label');
const hudLeftValue = document.getElementById('hud-left-value');
const hudRightLabel = document.getElementById('hud-right-label');
const hudRightValue = document.getElementById('hud-right-value');


/* ============================================================
   4. Spielzustand
   ============================================================ */
let state = State.MENU;
let mode = 'survival';

let rings = [];             // aktive Ringe
let particles = [];         // Funken bei Treffer/Verfehlen
let pops = [];              // aufgehende Lichtringe bei Treffer

let player = { nx: 0, ny: 0, tnx: 0, tny: 0 }; // Position (nx/ny) und Ziel (tnx/tny), jeweils -1..1

let score = 0, hits = 0, lives = 3, combo = 0;
let elapsed = 0;            // verstrichene Spielzeit
let timeLeft = 60;          // Restzeit im Zeitdruck-Modus
let spawnTimer = 0;         // bis zum naechsten Ring
let countdown = 0;          // 3-2-1-Los
let dim = 0;                // kurzes Abdunkeln bei Verfehlen
let comboFade = 0;          // Einblendung der Combo-Anzeige
let time = 0;               // Gesamtlaufzeit (fuer Animationen)
let ringCount = 0;          // zaehlt Ringe, um die Farbe abzuwechseln

// Eingabe per Neigung
let useTilt = false;
let neutralBeta = null, neutralGamma = null; // Nullstellung des Handys


/* ============================================================
   5. Hilfsfunktionen
   ============================================================ */
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

// Bestwerte sicher aus dem localStorage lesen/schreiben.
function loadBest(key) {
  try { return parseFloat(localStorage.getItem(key)) || 0; }
  catch (e) { return 0; }
}
function saveBest(key, value) {
  try { localStorage.setItem(key, String(value)); }
  catch (e) { /* localStorage evtl. gesperrt - egal */ }
}
let bestSurvival = loadBest('ringflug_survival');
let bestTimeattack = loadBest('ringflug_timeattack');


/* ============================================================
   6. Eingabe (Neigung, Maus, Finger, Tastatur)
   ============================================================ */

// Neigungssensor: setzt die Zielposition des Fliegers.
function onOrientation(e) {
  if (e.beta === null || e.gamma === null) return; // kein echter Sensor
  useTilt = true;
  // Beim ersten Wert die aktuelle Haltung als Nullstellung merken.
  if (neutralBeta === null) { neutralBeta = e.beta; neutralGamma = e.gamma; }

  let dg = e.gamma - neutralGamma;  // links/rechts
  let db = e.beta - neutralBeta;    // vor/zurueck

  // Kleine Totzone gegen Zittern der Hand.
  const dz = 2;
  dg = Math.abs(dg) < dz ? 0 : dg - Math.sign(dg) * dz;
  db = Math.abs(db) < dz ? 0 : db - Math.sign(db) * dz;

  player.tnx = clamp(dg / TILT_RANGE, -1, 1);
  player.tny = clamp(db / TILT_RANGE, -1, 1);
}

// Auf iOS muss der Sensorzugriff per Nutzeraktion erlaubt werden.
async function requestTilt() {
  if (typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      if (await DeviceOrientationEvent.requestPermission() === 'granted') enableTilt();
    } catch (e) { /* abgelehnt - Maus/Finger bleibt aktiv */ }
  } else if (window.DeviceOrientationEvent) {
    enableTilt();
  }
}
function enableTilt() {
  // Nur abonnieren. useTilt wird erst true, wenn echte Werte kommen,
  // damit am Laptop (Sensor gemeldet, aber ohne Daten) die Maus aktiv bleibt.
  neutralBeta = null;
  neutralGamma = null;
  window.addEventListener('deviceorientation', onOrientation);
}

// Maus/Finger: Flieger folgt dem Zeiger direkt.
function onPointer(e) {
  if (useTilt) return;
  const r = canvas.getBoundingClientRect();
  player.tnx = clamp((e.clientX - r.left - r.width / 2) / marginX, -1, 1);
  player.tny = clamp((e.clientY - r.top - r.height / 2) / marginY, -1, 1);
}
canvas.addEventListener('pointermove', onPointer);
canvas.addEventListener('pointerdown', onPointer);

// Tippen auf den Bildschirm setzt die Neigungs-Nullstellung neu.
canvas.addEventListener('click', () => {
  if (useTilt) { neutralBeta = null; neutralGamma = null; }
});

// Tastatur als Zusatz am Laptop.
const keys = {};
window.addEventListener('keydown', e => { keys[e.key] = true; });
window.addEventListener('keyup', e => { keys[e.key] = false; });


/* ============================================================
   7. Spielablauf
   ============================================================ */

// Startet eine neue Runde im gewaehlten Modus.
function startGame(selectedMode) {
  mode = selectedMode;
  rings = [];
  particles = [];
  pops = [];
  ringCount = 0;
  player = { nx: 0, ny: 0, tnx: 0, tny: 0 };
  neutralBeta = null;       // Nullstellung neu auf aktuelle Haltung setzen
  neutralGamma = null;
  score = 0; hits = 0; lives = 3; combo = 0;
  elapsed = 0; timeLeft = 60; spawnTimer = 0; countdown = 3; dim = 0;
  state = State.COUNTDOWN;
  menu.classList.add('hidden');
  gameover.classList.add('hidden');
  hud.classList.add('active');
}

// Erzeugt einen neuen Ring an einer zufaelligen Stelle.
function spawnRing() {
  const hue = (ringCount % 2 === 0) ? 'mint' : 'green';   // Farben abwechselnd
  const sizes = [0.72, 0.95, 1.12];                       // mal kleiner, mal groesser
  const sizeMul = sizes[Math.floor(Math.random() * sizes.length)];
  ringCount++;
  rings.push({
    nx: (Math.random() * 2 - 1) * 0.7,                    // Zielposition auf dem Schirm
    ny: (Math.random() * 2 - 1) * 0.7,
    d: 1,                                                 // Tiefe (1 = weit weg)
    R: ringMaxR * sizeMul * 0.25,                         // aktueller Aussenradius
    scored: false,
    hue, sizeMul,
    rot: Math.random() * PI * 2,                          // Startdrehung
    rotV: (Math.random() < 0.5 ? -1 : 1) * (0.1 + Math.random() * 0.2) // sanftes Drehen
  });
}

// Tempo und Abstand der Ringe (im Durchhalten-Modus mit der Zeit steigend).
function currentRate() {
  return mode === 'survival' ? 0.34 + elapsed * 0.005 : 0.4;
}
function currentSpawnInterval() {
  return mode === 'survival' ? Math.max(0.8, 1.5 - elapsed * 0.012) : 1.3;
}

// Wertet einen Ring aus: durchgeflogen (success) oder verpasst.
function resolveRing(ring, success) {
  if (success) {
    combo++;
    hits++;
    score = (mode === 'survival') ? elapsed : hits;
    spawnBurst(ring, true);
    if (combo >= 2) { comboEl.textContent = combo + 'x'; comboFade = 0.8; }
  } else {
    combo = 0;
    spawnBurst(ring, false);
    dim = 0.3;
    if (mode === 'survival') {
      lives--;
      if (lives <= 0) endGame();
    }
  }
}

// Beendet die Runde und zeigt das Ergebnis.
function endGame() {
  state = State.OVER;
  hud.classList.remove('active');

  let finalScore, label, isRecord = false;
  if (mode === 'survival') {
    finalScore = elapsed.toFixed(1) + ' s';
    label = 'durchgehalten';
    if (elapsed > bestSurvival) { bestSurvival = elapsed; saveBest('ringflug_survival', elapsed); isRecord = true; }
  } else {
    finalScore = hits;
    label = hits === 1 ? 'Ring getroffen' : 'Ringe getroffen';
    if (hits > bestTimeattack) { bestTimeattack = hits; saveBest('ringflug_timeattack', hits); isRecord = true; }
  }

  document.getElementById('result-score').textContent = finalScore;
  document.getElementById('result-label').textContent = label;
  document.getElementById('new-record').style.display = isRecord ? 'block' : 'none';
  updateBestDisplay();
  gameover.classList.remove('hidden');
}

// Schreibt die Bestwerte ins Startmenue.
function updateBestDisplay() {
  document.getElementById('best-survival').textContent = bestSurvival.toFixed(1) + ' s';
  document.getElementById('best-timeattack').textContent = bestTimeattack + ' Ringe';
}

// Aktualisiert die HUD-Anzeige je nach Modus.
function updateHud() {
  if (mode === 'survival') {
    hudLeftLabel.textContent = 'ZEIT';
    hudLeftValue.textContent = elapsed.toFixed(1) + ' s';
    hudRightLabel.textContent = 'LEBEN';
    hudRightValue.textContent = '♥'.repeat(Math.max(0, lives)) || '–';
  } else {
    hudLeftLabel.textContent = 'RINGE';
    hudLeftValue.textContent = hits;
    hudRightLabel.textContent = 'ZEIT';
    hudRightValue.textContent = Math.ceil(timeLeft) + ' s';
  }
}


/* ============================================================
   8. Effekte (Funken und Lichtringe)
   ============================================================ */
function spawnBurst(ring, success) {
  const sx = cx + ring.nx * marginX;
  const sy = cy + ring.ny * marginY;

  if (success) {
    // aufgehender Lichtring
    pops.push({ x: sx, y: sy, life: 0.55, max: 0.55 });
    // Funken in Mint- und Goldtoenen
    const cols = ['150,240,220', '200,255,240', '255,236,170'];
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * PI * 2;
      const sp = 80 + Math.random() * 200;
      particles.push({
        x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
        life: 0.8, max: 0.8, color: cols[i % cols.length],
        star: Math.random() < 0.5, grav: 70
      });
    }
  } else {
    // dezente graue Woelkchen beim Verfehlen
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * PI * 2;
      const sp = 40 + Math.random() * 70;
      particles.push({
        x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.5, max: 0.5, color: '150,170,130', star: false, grav: 20
      });
    }
  }
}


/* ============================================================
   9. Zeichnen
   ============================================================ */

// Himmel-Hintergrund.
function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#7f98e6');
  g.addColorStop(0.5, '#6681dd');
  g.addColorStop(1, '#5070cf');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// Ein Ring (dein gezeichnetes Bild), der auf dich zu waechst.
function drawRing(ring) {
  const img = ringImg[ring.hue];
  const sx = cx + ring.nx * marginX;
  const sy = cy + ring.ny * marginY;
  const R = ring.R || 0;
  const size = R * 2.1;                 // Bildbreite aus dem Aussenradius
  const catchR = ringMaxR * ring.sizeMul;
  const diag = Math.hypot(W, H);

  // Deckkraft: beim Heranwachsen einblenden, erst ganz am Ende ausblenden.
  let alpha = Math.min(1, 0.4 + (R / catchR) * 0.6);
  const fadeStart = diag * 0.55, fadeEnd = diag * 0.95;
  if (R > fadeStart) alpha *= Math.max(0, 1 - (R - fadeStart) / (fadeEnd - fadeStart));

  if (size < 2 || alpha <= 0 || !img.complete || !img.naturalWidth) return;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(ring.rot + time * ring.rotV);
  ctx.globalAlpha = alpha;
  ctx.shadowColor = ring.hue === 'green' ? 'rgba(90,220,110,0.6)' : 'rgba(130,240,230,0.7)';
  ctx.shadowBlur = Math.min(16, R * 0.06);
  ctx.drawImage(img, -size / 2, -size / 2, size, size);
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Der Spieler: ein kleiner Papierflieger.
function drawPlayer() {
  const sx = cx + player.nx * marginX;
  const sy = cy + player.ny * marginY;
  const bank = clamp((player.tnx - player.nx) * 1.4, -0.4, 0.4); // neigt sich beim Lenken

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(bank);
  ctx.scale(1.25, 1.25);

  // weicher Schatten unter dem Flieger
  ctx.shadowColor = 'rgba(40,60,120,0.3)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;

  // linke Tragflaeche (helle Seite)
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(-14, 13); ctx.lineTo(0, 7); ctx.closePath(); ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // rechte Tragflaeche (Schattenseite)
  ctx.fillStyle = '#d6deec';
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(14, 13); ctx.lineTo(0, 7); ctx.closePath(); ctx.fill();

  // Mittelfalz
  ctx.strokeStyle = 'rgba(110,125,160,0.85)';
  ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(0, 9); ctx.stroke();

  // Aussenkontur
  ctx.strokeStyle = 'rgba(110,125,160,0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(-14, 13); ctx.lineTo(0, 7); ctx.lineTo(14, 13); ctx.closePath(); ctx.stroke();

  ctx.restore();
}

// Aufgehende Lichtringe bei einem Treffer.
function drawPops() {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of pops) {
    const t = 1 - p.life / p.max;
    const r = ringMaxR * (0.6 + t * 1.4);
    ctx.globalAlpha = (1 - t) * 0.8;
    ctx.strokeStyle = 'rgba(170,245,225,1)';
    ctx.lineWidth = 3 * (1 - t) + 1;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, PI * 2); ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Funken (als Punkte oder kleine Sterne).
function drawParticles() {
  for (const pt of particles) {
    const a = pt.life / pt.max;
    ctx.fillStyle = `rgba(${pt.color},${a})`;
    if (pt.star) {
      drawStar(pt.x, pt.y, 3 * a + 1.5);
    } else {
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.5 * a + 1, 0, PI * 2); ctx.fill();
    }
  }
}

// Zeichnet einen vierzackigen Funkenstern.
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
   10. Hauptschleife
   ============================================================ */
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); // Zeitschritt, gedeckelt
  last = now;
  time += dt;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

// Berechnet den naechsten Zustand des Spiels.
function update(dt) {
  // Tastatursteuerung (nur ohne Neigung)
  if (!useTilt) {
    const s = dt * 2.5;
    if (keys['ArrowLeft'])  player.tnx = clamp(player.tnx - s, -1, 1);
    if (keys['ArrowRight']) player.tnx = clamp(player.tnx + s, -1, 1);
    if (keys['ArrowUp'])    player.tny = clamp(player.tny - s, -1, 1);
    if (keys['ArrowDown'])  player.tny = clamp(player.tny + s, -1, 1);
  }

  // Flieger weich zur Zielposition fuehren
  const k = Math.min(1, dt * 12);
  player.nx += (player.tnx - player.nx) * k;
  player.ny += (player.tny - player.ny) * k;

  // Funken und Lichtringe altern lassen
  for (const pt of particles) {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vx *= 0.94;
    pt.vy = pt.vy * 0.94 + pt.grav * dt;
    pt.life -= dt;
  }
  particles = particles.filter(p => p.life > 0);
  for (const p of pops) p.life -= dt;
  pops = pops.filter(p => p.life > 0);

  if (comboFade > 0) comboFade -= dt;
  if (dim > 0) dim -= dt * 1.2;

  // Countdown vor dem Start
  if (state === State.COUNTDOWN) {
    countdown -= dt;
    if (countdown <= 0) { state = State.PLAYING; last = performance.now(); }
    return;
  }
  if (state !== State.PLAYING) return;

  // Zeit und Modus-Logik
  elapsed += dt;
  if (mode === 'survival') score = elapsed;
  if (mode === 'timeattack') {
    timeLeft -= dt;
    if (timeLeft <= 0) { timeLeft = 0; endGame(); return; }
  }

  // neue Ringe erzeugen
  spawnTimer -= dt;
  if (spawnTimer <= 0) { spawnRing(); spawnTimer = currentSpawnInterval(); }

  // Ringe wachsen lassen und auswerten
  const diag = Math.hypot(W, H);
  const px = cx + player.nx * marginX;
  const py = cy + player.ny * marginY;
  for (const ring of rings) {
    const sx = cx + ring.nx * marginX;
    const sy = cy + ring.ny * marginY;
    const farR = Math.max(sx, W - sx, sy, H - sy); // Abstand zum weitesten Rand

    // Tiefe nimmt gleichmaessig ab, dadurch waechst R = K/d beschleunigt
    // und wird nie langsamer (echter Perspektiveffekt).
    ring.d -= currentRate() * dt;
    if (ring.d < 0.012) ring.d = 0.012;
    ring.R = (ringMaxR * ring.sizeMul * 0.25) / ring.d;

    // Entscheidung, wenn der Ring mittelgross ist: der Flieger muss nah an
    // der Ringmitte sein. Danach waechst der Ring nur noch optisch weiter.
    const decR = Math.min(farR, ringMaxR * ring.sizeMul * 1.4);
    if (!ring.scored && ring.R >= decR) {
      ring.scored = true;
      const inside = Math.hypot(sx - px, sy - py) <= decR * 0.55;
      resolveRing(ring, inside);
    }
  }
  // Ringe entfernen, sobald sie ueber den ganzen Bildschirm hinausgewachsen sind
  rings = rings.filter(r => r.R < diag * 1.0);

  updateHud();
}

// Zeichnet den aktuellen Zustand.
function render() {
  drawBackground();

  // Ringe von klein (hinten) nach gross (vorne) zeichnen
  rings.sort((a, b) => a.R - b.R);
  for (const ring of rings) drawRing(ring);
  ctx.shadowBlur = 0;

  drawPops();
  drawParticles();
  if (state === State.PLAYING || state === State.COUNTDOWN) drawPlayer();

  // sanftes Abdunkeln kurz nach einem Verfehlen
  if (dim > 0) {
    ctx.fillStyle = `rgba(70,95,175,${Math.max(0, dim) * 0.45})`;
    ctx.fillRect(0, 0, W, H);
  }

  // Countdown gross in der Mitte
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

  // Combo-Anzeige ein-/ausblenden
  comboEl.style.opacity = comboFade > 0 ? Math.min(1, comboFade * 2) : 0;
}


/* ============================================================
   11. Menue verknuepfen und starten
   ============================================================ */

// passenden Steuerungshinweis anzeigen
document.getElementById('control-hint').textContent =
  (typeof DeviceOrientationEvent !== 'undefined')
    ? 'Auf dem Handy mit Neigung, sonst mit Maus oder Finger. Tippen kalibriert die Neigung neu.'
    : 'Steuerung mit der Maus oder den Pfeiltasten.';

updateBestDisplay();

// Modus-Buttons: erst Sensor-Erlaubnis anfragen, dann starten.
document.querySelectorAll('[data-mode]').forEach(btn => {
  btn.addEventListener('click', async () => {
    await requestTilt();
    startGame(btn.dataset.mode);
  });
});

// Buttons im Game-Over-Bildschirm
document.getElementById('retry').addEventListener('click', () => startGame(mode));
document.getElementById('to-menu').addEventListener('click', () => {
  state = State.MENU;
  gameover.classList.add('hidden');
  menu.classList.remove('hidden');
});

// los geht's
requestAnimationFrame(loop);
