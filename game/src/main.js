// Emberwing — Canyon Run
// An original golden-hour flight game: take off from a desert strip, thread
// eight rings down a river canyon, and land on the far runway. Everything is
// drawn with canvas paths and every sound is synthesised; no external assets.

const canvas = document.getElementById('sky');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed') || 7) || 7;
const SHOT = params.get('shot') || '';

let W = 1280, H = 800, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize); resize();

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const D2R = Math.PI / 180;
function mulberry(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rng = mulberry(SEED * 7919 + 13);

// ---- world geography -------------------------------------------------------
// A river bends through a flat valley floor; red mesas rise on both sides.
const riverX = (z) => Math.sin(z * 0.00045) * 650 + Math.sin(z * 0.0013 + 1.7) * 120;
const RUNWAY_A = { x: 0, z0: -100, z1: 950, w: 46 };           // departure strip
const RUNWAY_B = { x: Math.round(riverX(10300)), z0: 9850, z1: 10750, w: 46 }; // destination

function terrainH(x, z) {
  const d = Math.abs(x - riverX(z));
  let h = smooth(520, 2100, d) * 430;                            // mesa walls
  h += smooth(900, 3200, d) * 260 * (0.6 + 0.4 * Math.sin(x * 0.0011 + z * 0.0007));
  h += Math.max(0, Math.sin(x * 0.004 + z * 0.0021)) * smooth(420, 900, d) * 46; // foothill ripples
  h += smooth(260, 520, d) * 26;                                 // valley shoulders
  // Flatten aprons around both runways so they sit on honest ground.
  for (const r of [RUNWAY_A, RUNWAY_B]) {
    const dx = Math.max(0, Math.abs(x - r.x) - r.w * 2.4);
    const dz = Math.max(0, r.z0 - 260 - z, z - (r.z1 + 260));
    const flat = smooth(0, 420, Math.hypot(dx, dz));
    h *= flat;
  }
  return h;
}
const onRunway = (r, x, z) => Math.abs(x - r.x) <= r.w / 2 && z >= r.z0 && z <= r.z1;

// Eight rings follow the river, alternating height so the line keeps moving.
const RINGS = [];
for (let i = 0; i < 8; i++) {
  const z = 1750 + i * 980;
  RINGS.push({ x: riverX(z) + (i % 2 ? 150 : -150), y: [150, 240, 120, 300, 180, 110, 260, 140][i], z, r: 58, done: false });
}

// Scattered cacti, rocks and scrub on the valley floor (deterministic).
const PROPS = [];
for (let i = 0; i < 420; i++) {
  const z = rng() * 11500 - 300;
  const side = rng() < 0.5 ? -1 : 1;
  const x = riverX(z) + side * (130 + rng() * 620);
  if (onRunway(RUNWAY_A, x, z) || onRunway(RUNWAY_B, x, z)) continue;
  PROPS.push({ x, z, kind: rng() < 0.45 ? 'cactus' : rng() < 0.6 ? 'rock' : 'scrub', s: 0.7 + rng() * 1.1, lean: rng() * 0.24 - 0.12 });
}
const CLOUDS = [];
for (let i = 0; i < 46; i++) CLOUDS.push({ x: (rng() - 0.5) * 9000, y: 620 + rng() * 520, z: rng() * 12500 - 600, s: 180 + rng() * 380, drift: 2 + rng() * 4 });

// ---- plane & game state ----------------------------------------------------
const P = {};   // plane
const G = {};   // game
function reset(toAir = false) {
  Object.assign(P, {
    x: RUNWAY_A.x, y: 3, z: 40, heading: 0, pitch: 0, roll: 0,
    speed: 0, throttle: 0, vs: 0, gear: true, flaps: 0, onGround: true, prop: 0,
  });
  Object.assign(G, {
    mode: 'title', rings: 0, score: 0, time: 0, message: '', msgT: 0,
    camera: 'chase', muted: false, shake: 0, flash: 0, verdict: '', detail: '',
    landedAt: 0, best: Number(localStorage.getItem('emberwing-best') || 0),
  });
  for (const r of RINGS) r.done = false;
  particles.length = 0;
  if (toAir) {
    Object.assign(P, { x: riverX(1200) - 60, y: 210, z: 1200, speed: 118, throttle: 0.72, gear: false, onGround: false });
    G.mode = 'fly';
  }
  announce('Emberwing Canyon Run. Press Enter to take off.');
}
const particles = [];
function announce(t) { statusEl.textContent = t; }
function say(t, secs = 3.2) { G.message = t; G.msgT = secs; announce(t); }

// ---- audio (synthesised, starts on first input) ----------------------------
let AC = null, engineOsc = null, engineGain = null, windGain = null;
function audio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = AC.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 55;
    const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    engineGain = AC.createGain(); engineGain.gain.value = 0;
    engineOsc.connect(lp).connect(engineGain).connect(AC.destination); engineOsc.start();
    const buf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
    const bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900;
    windGain = AC.createGain(); windGain.gain.value = 0;
    src.connect(bp).connect(windGain).connect(AC.destination); src.start();
  } catch { AC = null; }
}
function beep(freq, dur = 0.16, type = 'sine', vol = 0.16, when = 0) {
  if (!AC || G.muted) return;
  const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + when;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
}
const chime = () => { beep(880, 0.22); beep(1318, 0.3, 'sine', 0.14, 0.09); };
const thud = () => { beep(64, 0.5, 'triangle', 0.34); beep(42, 0.7, 'sine', 0.3, 0.05); };

// ---- input -----------------------------------------------------------------
const keys = new Set();
let mouseSteer = null;
window.addEventListener('keydown', (e) => {
  audio();
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  if (k === 'enter') {
    if (G.mode === 'title' || G.mode === 'win' || G.mode === 'crash') { reset(); G.mode = 'fly'; say('Throttle up with Shift — rotate at 65 knots.'); }
  } else if (k === 'p' || k === 'escape') {
    if (G.mode === 'fly') G.mode = 'pause'; else if (G.mode === 'pause' || G.mode === 'help') G.mode = 'fly';
  } else if (k === 'h') { G.mode = G.mode === 'help' ? 'fly' : 'help'; }
  else if (k === 'm') { G.muted = !G.muted; say(G.muted ? 'Sound off' : 'Sound on', 1.4); }
  else if (k === 'c') { G.camera = G.camera === 'chase' ? 'cockpit' : 'chase'; say(G.camera === 'chase' ? 'Chase camera' : 'Cockpit camera', 1.4); }
  else if (k === 'g' && G.mode === 'fly' && !P.onGround) { P.gear = !P.gear; beep(P.gear ? 520 : 392, 0.12, 'square', 0.07); say(P.gear ? 'Gear down' : 'Gear up', 1.4); }
  else if (k === 'f' && G.mode === 'fly') { P.flaps = (P.flaps + 1) % 3; say(['Flaps up', 'Flaps half', 'Flaps full'][P.flaps], 1.4); }
  else if (k === 'r' && (G.mode === 'fly' || G.mode === 'pause')) { reset(); G.mode = 'fly'; }
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('pointermove', (e) => { mouseSteer = { x: (e.clientX / W - 0.5) * 2, y: (e.clientY / H - 0.5) * 2 }; });
canvas.addEventListener('pointerdown', () => {
  audio();
  if (G.mode === 'title' || G.mode === 'win' || G.mode === 'crash') { reset(); G.mode = 'fly'; say('Throttle up with Shift — rotate at 65 knots.'); }
});
const held = (...ks) => ks.some((k) => keys.has(k));

// ---- flight model ----------------------------------------------------------
function step(dt) {
  if (G.mode !== 'fly') return;
  G.time += dt;
  if (G.msgT > 0) G.msgT -= dt;
  G.flash = Math.max(0, G.flash - dt * 2.2);
  G.shake = Math.max(0, G.shake - dt * 3);

  // Throttle: Shift/E up, Ctrl/Q down, digits set directly.
  if (held('shift', 'e')) P.throttle = clamp(P.throttle + dt * 0.55, 0, 1);
  if (held('control', 'q')) P.throttle = clamp(P.throttle - dt * 0.55, 0, 1);
  for (let i = 0; i <= 9; i++) if (keys.has(String(i))) P.throttle = i / 9;

  // Stick: keys first, mouse as a gentle alternative.
  let stickX = (held('arrowright', 'd') ? 1 : 0) - (held('arrowleft', 'a') ? 1 : 0);
  let stickY = (held('arrowdown', 's') ? 1 : 0) - (held('arrowup', 'w') ? 1 : 0); // pull = climb
  if (!stickX && !stickY && mouseSteer && !P.onGround) {
    stickX = clamp(mouseSteer.x * 1.4, -1, 1);
    stickY = clamp(-mouseSteer.y * 1.2, -1, 1);
  }
  const authority = clamp(P.speed / 90, 0.25, 1.15);
  if (P.onGround) {
    P.roll = lerp(P.roll, 0, dt * 6);
    P.pitch = lerp(P.pitch, stickY > 0 && P.speed > 58 ? 0.16 : 0, dt * 3.2);
    if (P.speed > 30) P.heading += stickX * dt * 0.12 * clamp(P.speed / 60, 0, 1);
  } else {
    P.roll = clamp(P.roll + stickX * dt * 1.9 * authority, -1.15, 1.15);
    if (!stickX) P.roll = lerp(P.roll, 0, dt * 1.1);               // gentle self-level
    P.pitch = clamp(P.pitch + stickY * dt * 0.85 * authority, -0.62, 0.58);
    if (!stickY) P.pitch = lerp(P.pitch, 0.02, dt * 0.55);
  }

  // Energy: thrust, drag (gear/flaps cost speed), gravity along the flight path.
  const drag = 0.00042 * P.speed * P.speed + (P.gear ? 0.55 : 0) + P.flaps * 0.5;
  let accel = P.throttle * 7.4 - drag - Math.sin(P.pitch) * 9.2;
  if (P.onGround) accel -= held('b') ? 6.5 : 0.55;                  // rolling friction / brakes
  P.speed = clamp(P.speed + accel * dt * 1.94, 0, 235);             // knots

  const stallSpeed = 54 - P.flaps * 6;
  const stalled = !P.onGround && P.speed < stallSpeed;
  if (stalled) { P.pitch = lerp(P.pitch, -0.34, dt * 1.6); if (Math.random() < dt * 2) beep(1180, 0.09, 'square', 0.05); }

  // Turn from bank; move through the world.
  if (!P.onGround) P.heading += Math.sin(P.roll) * dt * (52 / Math.max(52, P.speed)) * 1.55;
  const v = P.speed * 0.514;                                        // m/s
  const prevZ = P.z, prevY = P.y;
  P.x += Math.sin(P.heading) * Math.cos(P.pitch) * v * dt;
  P.z += Math.cos(P.heading) * Math.cos(P.pitch) * v * dt;
  if (!P.onGround) {
    P.vs = Math.sin(P.pitch) * v - (stalled ? (stallSpeed - P.speed) * 0.22 : 0);
    P.y += P.vs * dt;
  } else P.vs = 0;
  P.prop += dt * (6 + P.throttle * 46);

  // Liftoff.
  const ground = Math.max(terrainH(P.x, P.z), (onRunway(RUNWAY_A, P.x, P.z) || onRunway(RUNWAY_B, P.x, P.z)) ? 0 : -999);
  if (P.onGround && P.pitch > 0.07 && P.speed > 62) {
    P.onGround = false; P.y = ground + 4;
    say(G.rings === 0 && P.z < 1400 ? 'Airborne. Gear up with G, first ring ahead.' : 'Airborne.');
    beep(660, 0.18);
  }

  // Ring capture: crossing the ring plane near its centre.
  const ring = RINGS[G.rings];
  if (ring && !P.onGround && prevZ < ring.z && P.z >= ring.z) {
    const off = Math.hypot(P.x - ring.x, P.y - ring.y);
    if (off < ring.r) {
      ring.done = true; G.rings++;
      const bonus = Math.round(1000 + (1 - off / ring.r) * 600);
      G.score += bonus; G.flash = 1; chime();
      burst(ring.x, ring.y, ring.z, '#ffd166');
      say(G.rings >= RINGS.length ? 'All rings! Land on the far runway — gear down, slow and gentle.' : `Ring ${G.rings} of ${RINGS.length}  +${bonus}`);
    } else if (off < ring.r * 2.4) {
      say('So close — that ring still counts as missed. Turn back or press on.', 2.6);
      G.rings++; ring.done = true; // missed rings are gone; landing still scores
    }
  }

  // Touchdown / crash.
  if (!P.onGround && P.y <= ground + 3) {
    const onStrip = onRunway(RUNWAY_A, P.x, P.z) || onRunway(RUNWAY_B, P.x, P.z);
    const sink = -P.vs;
    if (!onStrip || !P.gear || sink > 7.5 || P.speed > 132 || Math.abs(P.roll) > 0.34) {
      crash(!onStrip ? 'You put her down in the scrub.' : !P.gear ? 'Belly landing — the gear was up.' :
        sink > 7.5 ? 'You arrived like a dropped piano.' : P.speed > 132 ? 'Far too fast to stop.' : 'A wingtip dug in.');
      return;
    }
    P.onGround = true; P.y = 3; P.pitch = 0; G.shake = clamp(sink / 9, 0.15, 0.8); thud();
    if (onRunway(RUNWAY_B, P.x, P.z) && G.rings >= RINGS.length) {
      const smoothBonus = Math.round(clamp(900 - sink * 110, 100, 900));
      const timeBonus = Math.max(0, Math.round(2400 - G.time * 9));
      G.score += smoothBonus + timeBonus;
      G.landedAt = G.time;
      win(sink, smoothBonus, timeBonus);
      return;
    }
    say(onRunway(RUNWAY_B, P.x, P.z) ? 'Down safely — but rings remain. Take off and finish the course.' : 'Back on the home strip. The canyon is still waiting.');
  }
  if (P.y > 1500) { P.y = 1500; P.pitch = Math.min(P.pitch, 0); }
  P.x = clamp(P.x, -5200, 5200); P.z = clamp(P.z, -1600, 13200);

  // Exhaust puffs and engine sound follow throttle and speed.
  if (Math.random() < dt * (4 + P.throttle * 22)) {
    particles.push({ x: P.x, y: P.y - 1, z: P.z, vx: -Math.sin(P.heading) * 6, vy: -1.5, vz: -Math.cos(P.heading) * 6, life: 0.9, c: 'rgba(255,214,170,' });
  }
  if (AC && engineGain) {
    const on = G.muted ? 0 : 1;
    engineOsc.frequency.value = 48 + P.throttle * 74 + P.speed * 0.12;
    engineGain.gain.value = on * (0.012 + P.throttle * 0.05);
    windGain.gain.value = on * clamp((P.speed - 60) / 2600, 0, 0.055);
  }
}
function burst(x, y, z, c) {
  for (let i = 0; i < 42; i++) {
    const a = rng() * Math.PI * 2, s = 8 + rng() * 26;
    particles.push({ x, y, z, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: (rng() - 0.5) * 10, life: 1.1, c: c === '#ffd166' ? 'rgba(255,209,102,' : 'rgba(255,140,80,' });
  }
}
function crash(why) {
  G.mode = 'crash'; G.verdict = 'The canyon keeps the plane'; G.detail = why; G.shake = 1.4; thud();
  burst(P.x, Math.max(P.y, 6), P.z, '#ff8c50');
  if (AC && engineGain) { engineGain.gain.value = 0; windGain.gain.value = 0; }
  announce(`Crashed. ${why} Press Enter to try again.`);
}
function win(sink, smoothBonus, timeBonus) {
  G.mode = 'win';
  G.verdict = sink < 2 ? 'Feather landing' : sink < 4 ? 'Smooth arrival' : 'Firm, but home';
  G.detail = `Landing +${smoothBonus} · time bonus +${timeBonus} · ${fmtTime(G.time)} on the clock`;
  if (G.score > G.best) { G.best = G.score; localStorage.setItem('emberwing-best', String(G.best)); }
  chime(); setTimeout(chime, 220);
  if (AC && engineGain) { engineGain.gain.value = 0; windGain.gain.value = 0; }
  announce(`Landed. Score ${G.score}. Press Enter to fly again.`);
}
const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ---- camera & projection ---------------------------------------------------
let cam = { x: 0, y: 0, z: 0, fx: 0, fz: 1, rx: 1, rz: 0 };
function updateCamera(t) {
  const fx = Math.sin(P.heading), fz = Math.cos(P.heading);
  const rx = fz, rz = -fx;
  const back = G.camera === 'chase' ? 42 : 0;
  const up = G.camera === 'chase' ? 13 : 2.2;
  // On the title screen, orbit the parked plane for a postcard view.
  if (G.mode === 'title') {
    const a = t * 0.11;
    cam = { x: P.x + Math.sin(a) * 58, y: 17 + Math.sin(t * 0.23) * 3, z: P.z + Math.cos(a) * 58, fx: -Math.sin(a), fz: -Math.cos(a), rx: -Math.cos(a), rz: Math.sin(a) };
    return;
  }
  cam = { x: P.x - fx * back, y: P.y + up, z: P.z - fz * back, fx, fz, rx, rz };
}
function project(x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const cz = dx * cam.fx + dz * cam.fz;
  const cx = dx * cam.rx + dz * cam.rz;
  if (cz < 4) return null;
  const f = H * 1.05;
  let sx = W / 2 + (cx / cz) * f;
  let sy = H * 0.54 - (dy / cz) * f + (G.mode === 'title' ? 0 : P.pitch * f * 0.72);
  if (G.mode !== 'title' && G.camera === 'chase') { // bank the whole world a little
    const a = -P.roll * 0.55, ox = sx - W / 2, oy = sy - H * 0.54;
    sx = W / 2 + ox * Math.cos(a) - oy * Math.sin(a);
    sy = H * 0.54 + ox * Math.sin(a) + oy * Math.cos(a);
  }
  return { x: sx, y: sy, z: cz, s: f / cz };
}

// ---- scenery ---------------------------------------------------------------
function drawSky(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2b1b4d'); g.addColorStop(0.34, '#6d2a5e'); g.addColorStop(0.55, '#c94f4f');
  g.addColorStop(0.72, '#f08a4b'); g.addColorStop(1, '#f7c873');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // Low sun ahead-left, with a halo.
  const sun = project(cam.x + cam.fx * 9000 - cam.rx * 2600, 780, cam.z + cam.fz * 9000 - cam.rz * 2600);
  if (sun) {
    const halo = ctx.createRadialGradient(sun.x, sun.y, 8, sun.x, sun.y, 340);
    halo.addColorStop(0, 'rgba(255,236,190,0.95)'); halo.addColorStop(0.18, 'rgba(255,190,110,0.55)'); halo.addColorStop(1, 'rgba(255,160,90,0)');
    ctx.fillStyle = halo; ctx.fillRect(sun.x - 340, sun.y - 340, 680, 680);
    ctx.fillStyle = '#fff3cf'; ctx.beginPath(); ctx.arc(sun.x, sun.y, 44, 0, Math.PI * 2); ctx.fill();
  }
  // Early stars up high.
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  for (let i = 0; i < 70; i++) {
    const sx = ((i * 173.3 + SEED * 41) % W), sy = ((i * 97.7) % (H * 0.3));
    ctx.globalAlpha = 0.25 + 0.55 * Math.abs(Math.sin(t * 0.7 + i));
    ctx.fillRect(sx, sy, 1.8, 1.8);
  }
  ctx.globalAlpha = 1;
}
function shadeFor(h, x, z, dist) {
  const nearStrip = (Math.abs(x - RUNWAY_A.x) < 130 && z > RUNWAY_A.z0 - 200 && z < RUNWAY_A.z1 + 200) || (Math.abs(x - RUNWAY_B.x) < 130 && z > RUNWAY_B.z0 - 200 && z < RUNWAY_B.z1 + 200);
  const river = !nearStrip && Math.abs(x - riverX(z)) < 54 && h < 24;
  let c;
  if (river) c = [38, 128, 138];
  else if (h < 14) c = [214, 154, 92];          // valley sand
  else if (h < 70) c = [196, 116, 70];          // scrub shoulders
  else if (h < 210) c = [168, 82, 58];          // red rock
  else if (h < 430) c = [140, 66, 62];          // mesa walls
  else c = [112, 62, 78];                        // high plateau in dusk
  const band = 0.92 + 0.13 * Math.sin(h * 0.055 + Math.sin(z * 0.001) * 2); // strata
  const fog = clamp(dist / 6800, 0, 0.78);
  const mix = (v, f) => Math.round(lerp(v * band, f, fog));
  return `rgb(${mix(c[0], 238)},${mix(c[1], 150)},${mix(c[2], 104)})`;
}
function drawTerrain() {
  const rows = [];
  for (let i = 0; i <= 34; i++) rows.push(55 * Math.pow(1.185, i));       // 55 m … ~7.4 km
  const cols = 36;
  const grid = rows.map((dist) => {
    const row = [];
    for (let j = 0; j <= cols; j++) {
      const side = (j / cols - 0.5) * 2 * dist * 1.28;
      const x = cam.x + cam.fx * dist + cam.rx * side;
      const z = cam.z + cam.fz * dist + cam.rz * side;
      const y = terrainH(x, z);
      row.push({ p: project(x, y, z), x, y, z, dist });
    }
    return row;
  });
  for (let i = grid.length - 2; i >= 0; i--) {
    for (let j = 0; j < cols; j++) {
      const a = grid[i][j], b = grid[i][j + 1], c = grid[i + 1][j + 1], d = grid[i + 1][j];
      if (!a.p || !b.p || !c.p || !d.p) continue;
      const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2, mh = (a.y + c.y) / 2;
      ctx.fillStyle = shadeFor(mh, mx, mz, a.dist);
      ctx.beginPath();
      ctx.moveTo(a.p.x, a.p.y); ctx.lineTo(b.p.x, b.p.y); ctx.lineTo(c.p.x, c.p.y); ctx.lineTo(d.p.x, d.p.y);
      ctx.closePath(); ctx.fill();
    }
  }
}
function drawRunway(r, label) {
  const hw = r.w / 2;
  const corners = [[r.x - hw, r.z0], [r.x + hw, r.z0], [r.x + hw, r.z1], [r.x - hw, r.z1]].map(([x, z]) => project(x, 0.6, z));
  if (corners.some((p) => !p)) return;
  ctx.fillStyle = '#3a3340';
  ctx.beginPath(); corners.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.fill();
  // Threshold piano keys, centreline dashes, edge lights.
  for (let i = -3; i <= 3; i++) {
    const a = project(r.x + i * 5.4, 0.8, r.z0 + 8), b = project(r.x + i * 5.4, 0.8, r.z0 + 62);
    if (a && b) { ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(1, a.s * 2.2); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  }
  for (let z = r.z0 + 110; z < r.z1 - 60; z += 90) {
    const a = project(r.x, 0.8, z), b = project(r.x, 0.8, z + 42);
    if (a && b) { ctx.strokeStyle = 'rgba(255,244,214,0.95)'; ctx.lineWidth = Math.max(1, a.s * 1.6); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  }
  for (let z = r.z0; z <= r.z1; z += 85) {
    for (const s of [-1, 1]) {
      const p = project(r.x + s * (hw + 3), 1.6, z);
      if (p && p.z < 5200) {
        ctx.fillStyle = 'rgba(255,205,110,0.95)';
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.s * 1.1, 1, 4.5), 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  for (let i = 1; i <= 6; i++) {
    const p = project(r.x, 2.2, r.z0 - i * 55);
    if (p && p.z < 5200) { ctx.fillStyle = 'rgba(160,240,255,0.95)'; ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.s * 1.3, 1.2, 5), 0, Math.PI * 2); ctx.fill(); }
  }
  const tag = project(r.x, 26, (r.z0 + r.z1) / 2);
  if (tag && tag.z > 500 && tag.z < 6000) {
    ctx.fillStyle = 'rgba(255,240,210,0.92)'; ctx.font = `700 ${clamp(tag.s * 15, 11, 26)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.fillText(label, tag.x, tag.y);
  }
}
function drawProps() {
  const near = PROPS.filter((p) => Math.hypot(p.x - cam.x, p.z - cam.z) < 1900)
    .sort((a, b) => Math.hypot(b.x - cam.x, b.z - cam.z) - Math.hypot(a.x - cam.x, a.z - cam.z));
  for (const p of near) {
    const gy = terrainH(p.x, p.z);
    const base = project(p.x, gy, p.z);
    if (!base) continue;
    const s = base.s * p.s;
    if (p.kind === 'cactus') {
      ctx.strokeStyle = '#2e6b4f'; ctx.lineWidth = Math.max(1.4, s * 1.5); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(base.x + p.lean * s * 8, base.y - s * 11); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(base.x, base.y - s * 6); ctx.lineTo(base.x - s * 3.4, base.y - s * 6); ctx.lineTo(base.x - s * 3.4, base.y - s * 9.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(base.x, base.y - s * 7.5); ctx.lineTo(base.x + s * 3.4, base.y - s * 7.5); ctx.lineTo(base.x + s * 3.4, base.y - s * 11); ctx.stroke();
    } else if (p.kind === 'rock') {
      ctx.fillStyle = '#8a5a4e';
      ctx.beginPath(); ctx.moveTo(base.x - s * 4, base.y); ctx.lineTo(base.x - s * 1.5, base.y - s * 4.4);
      ctx.lineTo(base.x + s * 2.6, base.y - s * 3.4); ctx.lineTo(base.x + s * 4.4, base.y); ctx.closePath(); ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(74,104,58,0.9)';
      ctx.beginPath(); ctx.ellipse(base.x, base.y - s * 1.6, s * 3.6, s * 1.9, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
}
function drawClouds(t) {
  for (const c of CLOUDS) {
    const x = c.x + ((t * c.drift) % 900);
    const p = project(x, c.y, c.z);
    if (!p || p.z > 9500) continue;
    const w = c.s * p.s;
    if (w < 6) continue;
    ctx.fillStyle = 'rgba(255,196,170,0.34)';
    for (const [ox, oy, r] of [[0, 0, 0.5], [-0.42, 0.08, 0.34], [0.42, 0.06, 0.38], [0.1, -0.16, 0.36]]) {
      ctx.beginPath(); ctx.ellipse(p.x + ox * w, p.y + oy * w * 0.4, r * w, r * w * 0.34, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,226,200,0.30)';
    ctx.beginPath(); ctx.ellipse(p.x, p.y - w * 0.07, w * 0.4, w * 0.13, 0, 0, Math.PI * 2); ctx.fill();
  }
}
function drawRings(t) {
  RINGS.forEach((ring, i) => {
    const c = project(ring.x, ring.y, ring.z);
    if (!c || c.z > 9000) return;
    const isNext = i === G.rings && G.mode !== 'title';
    const pulse = isNext ? 1 + Math.sin(t * 4.2) * 0.045 : 1;
    ctx.lineWidth = clamp(c.s * (isNext ? 4.4 : 3), 1.6, 15);
    ctx.strokeStyle = ring.done ? 'rgba(110,230,160,0.5)' : isNext ? 'rgba(255,209,102,0.98)' : 'rgba(94,234,212,0.66)';
    ctx.shadowColor = isNext ? 'rgba(255,180,60,0.9)' : 'transparent';
    ctx.shadowBlur = isNext ? 22 : 0;
    ctx.beginPath();
    for (let k = 0; k <= 40; k++) {
      const a = (k / 40) * Math.PI * 2;
      const p = project(ring.x + Math.cos(a) * ring.r * pulse, ring.y + Math.sin(a) * ring.r * pulse, ring.z);
      if (!p) continue;
      k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y);
    }
    ctx.stroke(); ctx.shadowBlur = 0;
    // Chevron markers so the ring reads at a glance from far away.
    if (isNext && c.z > 260) {
      ctx.fillStyle = 'rgba(255,209,102,0.95)';
      const bob = Math.sin(t * 3) * 5;
      ctx.beginPath(); ctx.moveTo(c.x - 11, c.y - ring.r * c.s - 26 + bob); ctx.lineTo(c.x + 11, c.y - ring.r * c.s - 26 + bob); ctx.lineTo(c.x, c.y - ring.r * c.s - 10 + bob); ctx.closePath(); ctx.fill();
    }
  });
}
function drawParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt; if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vy -= dt * 3;
    const s = project(p.x, p.y, p.z);
    if (!s) continue;
    ctx.fillStyle = p.c + clamp(p.life, 0, 0.85) + ')';
    ctx.beginPath(); ctx.arc(s.x, s.y, clamp(s.s * 2.6, 1, 9), 0, Math.PI * 2); ctx.fill();
  }
}

// ---- the aircraft ----------------------------------------------------------
function drawPlane(t) {
  if (G.camera === 'cockpit' && G.mode !== 'title') return drawCockpit(t);
  const title = G.mode === 'title';
  const c = title ? project(P.x, P.y + 4, P.z) : { x: W / 2, y: H * 0.62 + P.pitch * -40, s: H / 430 };
  if (!c) return;
  const u = (title ? clamp(c.s, 0.45, 1.5) : H / 430) * 10;   // unit ≈ wing chord scale
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(title ? Math.sin(t * 0.11) * 0.4 : -P.roll * 0.92);
  const wing = ctx.createLinearGradient(-15 * u, 0, 15 * u, 0);
  wing.addColorStop(0, '#b23a2e'); wing.addColorStop(0.5, '#f2762e'); wing.addColorStop(1, '#b23a2e');
  // Main wing with ember tips and aileron lines.
  ctx.fillStyle = wing;
  ctx.beginPath();
  ctx.moveTo(-15.5 * u, 1.6 * u); ctx.lineTo(-3.4 * u, -0.7 * u); ctx.lineTo(3.4 * u, -0.7 * u); ctx.lineTo(15.5 * u, 1.6 * u);
  ctx.lineTo(14.6 * u, 3.1 * u); ctx.lineTo(3.2 * u, 1.7 * u); ctx.lineTo(-3.2 * u, 1.7 * u); ctx.lineTo(-14.6 * u, 3.1 * u);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(90,26,20,0.55)'; ctx.lineWidth = Math.max(1, u * 0.16);
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * 8.6 * u, 0.55 * u); ctx.lineTo(s * 13.8 * u, 1.9 * u); ctx.stroke(); }
  // Flaps droop when selected.
  if (P.flaps) {
    ctx.fillStyle = '#8f2f26';
    for (const s of [-1, 1]) ctx.fillRect(s > 0 ? 3.4 * u : -8.4 * u, 1.7 * u, 5 * u, P.flaps * 0.55 * u);
  }
  // Tailplane and fin.
  ctx.fillStyle = '#c94a30';
  ctx.beginPath(); ctx.moveTo(-6.4 * u, 6.9 * u); ctx.lineTo(6.4 * u, 6.9 * u); ctx.lineTo(5.4 * u, 8.1 * u); ctx.lineTo(-5.4 * u, 8.1 * u); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-0.7 * u, 7.6 * u); ctx.lineTo(0, 3.4 * u); ctx.lineTo(0.9 * u, 7.6 * u); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(0, 5.1 * u, 0.62 * u, 0, Math.PI * 2); ctx.fill(); // ember roundel
  // Fuselage, spine stripe, canopy with a lit pilot silhouette.
  const body = ctx.createLinearGradient(0, -3.4 * u, 0, 8 * u);
  body.addColorStop(0, '#f6e3c8'); body.addColorStop(0.55, '#e8b07e'); body.addColorStop(1, '#b96a44');
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.ellipse(0, 2.2 * u, 2.55 * u, 6.1 * u, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#c94a30'; ctx.fillRect(-0.5 * u, -3.2 * u, 1 * u, 10.6 * u);
  const glass = ctx.createLinearGradient(0, -2.6 * u, 0, 1.6 * u);
  glass.addColorStop(0, 'rgba(190,235,255,0.95)'); glass.addColorStop(1, 'rgba(38,84,120,0.95)');
  ctx.fillStyle = glass;
  ctx.beginPath(); ctx.ellipse(0, -0.6 * u, 1.72 * u, 2.7 * u, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(30,24,40,0.85)';
  ctx.beginPath(); ctx.arc(0, 0.25 * u, 0.78 * u, 0, Math.PI * 2); ctx.fill();          // helmet
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath(); ctx.ellipse(-0.62 * u, -1.5 * u, 0.42 * u, 1.05 * u, -0.4, 0, Math.PI * 2); ctx.fill(); // glint
  // Propeller blur + spinner (nose points away, so we see the disc edge-on glow).
  ctx.strokeStyle = `rgba(255,230,190,${0.24 + P.throttle * 0.3})`; ctx.lineWidth = Math.max(1.4, u * 0.5);
  ctx.beginPath(); ctx.ellipse(0, -3.9 * u, 4.6 * u, 0.85 * u, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#7a2d22'; ctx.beginPath(); ctx.ellipse(0, -3.9 * u, 0.85 * u, 0.7 * u, 0, 0, Math.PI * 2); ctx.fill();
  // Landing gear.
  if (P.gear) {
    ctx.strokeStyle = '#3c3542'; ctx.lineWidth = Math.max(1.4, u * 0.42); ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(s * 2.2 * u, 2.4 * u); ctx.lineTo(s * 3.1 * u, 5.6 * u); ctx.stroke();
      ctx.fillStyle = '#241f2c'; ctx.beginPath(); ctx.ellipse(s * 3.1 * u, 6.1 * u, 0.72 * u, 1.05 * u, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#cfc4b8'; ctx.beginPath(); ctx.arc(s * 3.1 * u, 6.1 * u, 0.3 * u, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Navigation lights: red left, green right, strobing white tail.
  const blink = (t % 1.1) < 0.09;
  ctx.fillStyle = '#ff4d4d'; ctx.beginPath(); ctx.arc(-15.3 * u, 2.2 * u, 0.5 * u, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#39e07a'; ctx.beginPath(); ctx.arc(15.3 * u, 2.2 * u, 0.5 * u, 0, Math.PI * 2); ctx.fill();
  if (blink) { ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.beginPath(); ctx.arc(0, 8.2 * u, 0.55 * u, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
function drawCockpit(t) {
  // Nose, spinner and prop arc over a lit instrument coaming.
  const cx = W / 2, cy = H * 0.78;
  ctx.fillStyle = '#e8b07e';
  ctx.beginPath(); ctx.moveTo(cx - W * 0.13, H); ctx.quadraticCurveTo(cx, cy - H * 0.1, cx + W * 0.13, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c94a30'; ctx.fillRect(cx - 7, cy - H * 0.085, 14, H * 0.16);
  ctx.strokeStyle = `rgba(255,230,190,${0.2 + P.throttle * 0.32})`; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.ellipse(cx, cy - H * 0.09, W * 0.21, H * 0.035, Math.sin(P.prop) * 0.05, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(40,30,44,0.9)'; ctx.lineWidth = 16; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(W * 0.06, H); ctx.lineTo(W * 0.2, H * 0.34); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W * 0.94, H); ctx.lineTo(W * 0.8, H * 0.34); ctx.stroke();
  ctx.fillStyle = '#241b30'; ctx.fillRect(0, H * 0.845, W, H * 0.155);
  ctx.fillStyle = 'rgba(255,190,110,0.16)'; ctx.fillRect(0, H * 0.845, W, 3);
}

// ---- instruments & HUD -----------------------------------------------------
function dial(x, y, r, label, value, min, max, fmt, dangerFrom) {
  ctx.fillStyle = 'rgba(22,16,34,0.88)';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,150,0.75)'; ctx.lineWidth = 2; ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    const danger = dangerFrom !== undefined && min + (i / 10) * (max - min) >= dangerFrom;
    ctx.strokeStyle = danger ? '#ff6b5e' : 'rgba(255,240,214,0.85)';
    ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8);
    ctx.lineTo(x + Math.cos(a) * r * 0.94, y + Math.sin(a) * r * 0.94);
    ctx.stroke();
  }
  const a = Math.PI * 0.75 + clamp((value - min) / (max - min), 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78); ctx.stroke();
  ctx.fillStyle = '#fff3da'; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
  ctx.textAlign = 'center';
  ctx.font = `700 ${Math.max(13, r * 0.34)}px system-ui, sans-serif`;
  ctx.fillText(fmt(value), x, y + r * 0.52);
  ctx.font = `600 ${Math.max(9, r * 0.2)}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(255,224,178,0.85)';
  ctx.fillText(label, x, y + r * 0.78);
}
function horizon(x, y, r) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip();
  ctx.translate(x, y); ctx.rotate(-P.roll);
  const off = clamp(P.pitch, -0.6, 0.6) * r * 1.25;
  ctx.fillStyle = '#3d6ea8'; ctx.fillRect(-r * 1.6, -r * 1.6 + off, r * 3.2, r * 1.6);
  ctx.fillStyle = '#8a5a38'; ctx.fillRect(-r * 1.6, off, r * 3.2, r * 1.6);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-r * 1.6, off); ctx.lineTo(r * 1.6, off); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.4;
  for (const d of [-0.5, -0.25, 0.25, 0.5]) {
    ctx.beginPath(); ctx.moveTo(-r * 0.34, off + d * r); ctx.lineTo(r * 0.34, off + d * r); ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,209,150,0.75)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - r * 0.62, y); ctx.lineTo(x - r * 0.2, y); ctx.lineTo(x, y + r * 0.14); ctx.lineTo(x + r * 0.2, y); ctx.lineTo(x + r * 0.62, y);
  ctx.stroke();
}
function drawHUD(t) {
  if (G.mode === 'title') return;
  const headingDeg = ((P.heading / D2R) % 360 + 360) % 360;
  // Compass tape.
  const cw = Math.min(430, W * 0.42), cx = W / 2, cy = 40;
  ctx.fillStyle = 'rgba(22,16,34,0.62)';
  ctx.beginPath(); ctx.roundRect(cx - cw / 2, 14, cw, 46, 12); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.roundRect(cx - cw / 2, 14, cw, 46, 12); ctx.clip();
  ctx.textAlign = 'center'; ctx.font = '700 15px system-ui, sans-serif';
  for (let d = -60; d <= 60; d += 15) {
    const deg = Math.round((headingDeg + d) / 15) * 15;
    const x = cx + (deg - headingDeg) * (cw / 130);
    const label = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW', 360: 'N' }[((deg % 360) + 360) % 360];
    ctx.fillStyle = label ? '#ffd166' : 'rgba(255,240,214,0.7)';
    ctx.fillText(label || String(((deg % 360) + 360) % 360).padStart(3, '0'), x, 44);
    ctx.fillRect(x - 1, 48, 2, 7);
  }
  ctx.restore();
  ctx.fillStyle = '#ff8c50';
  ctx.beginPath(); ctx.moveTo(cx - 7, 14); ctx.lineTo(cx + 7, 14); ctx.lineTo(cx, 25); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff3da'; ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(`${String(Math.round(headingDeg)).padStart(3, '0')}°`, cx, 76);

  // Score block.
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(22,16,34,0.62)';
  ctx.beginPath(); ctx.roundRect(16, 14, 238, 92, 14); ctx.fill();
  ctx.fillStyle = '#ffd166'; ctx.font = '800 24px system-ui, sans-serif';
  ctx.fillText(`SCORE ${G.score}`, 30, 46);
  ctx.fillStyle = '#fff3da'; ctx.font = '700 16px system-ui, sans-serif';
  ctx.fillText(`Rings ${RINGS.filter((r) => r.done).length} / ${RINGS.length}`, 30, 72);
  ctx.fillText(`Time ${fmtTime(G.time)}`, 140, 72);
  for (let i = 0; i < RINGS.length; i++) {
    ctx.fillStyle = RINGS[i].done ? '#6ee6a0' : i === G.rings ? '#ffd166' : 'rgba(255,255,255,0.32)';
    ctx.beginPath(); ctx.arc(36 + i * 24, 92, 7, 0, Math.PI * 2); ctx.fill();
  }

  // Objective arrow + distance.
  const target = G.rings < RINGS.length ? RINGS[G.rings] : { x: RUNWAY_B.x, y: 60, z: (RUNWAY_B.z0 + RUNWAY_B.z1) / 2 };
  const dist = Math.hypot(target.x - P.x, target.z - P.z);
  const bearing = Math.atan2(target.x - P.x, target.z - P.z);
  let rel = bearing - P.heading;
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel < -Math.PI) rel += Math.PI * 2;
  ctx.save(); ctx.translate(W - 92, 74); ctx.rotate(rel);
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(13, 14); ctx.lineTo(0, 5); ctx.lineTo(-13, 14); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#fff3da'; ctx.font = '800 15px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(G.rings < RINGS.length ? `RING ${G.rings + 1}` : 'RUNWAY', W - 92, 122);
  ctx.fillText(dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`, W - 92, 142);

  // Minimap: river, rings, runways, plane.
  const mw = 148, mh = 196, mx = W - mw - 16, my = 158;
  ctx.fillStyle = 'rgba(22,16,34,0.62)';
  ctx.beginPath(); ctx.roundRect(mx, my, mw, mh, 14); ctx.fill();
  const mapX = (x) => mx + mw / 2 + x * 0.052;
  const mapY = (z) => my + mh - 12 - (z + 400) * 0.0148;
  ctx.strokeStyle = 'rgba(94,234,212,0.85)'; ctx.lineWidth = 3; ctx.beginPath();
  for (let z = -300; z <= 11200; z += 300) { const x = mapX(riverX(z)), y = mapY(z); z === -300 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  ctx.stroke();
  for (const r of [RUNWAY_A, RUNWAY_B]) {
    ctx.fillStyle = '#fff3da';
    ctx.fillRect(mapX(r.x) - 3, mapY(r.z1), 6, Math.max(8, mapY(r.z0) - mapY(r.z1)));
  }
  RINGS.forEach((r, i) => {
    ctx.strokeStyle = r.done ? '#6ee6a0' : i === G.rings ? '#ffd166' : 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(mapX(r.x), mapY(r.z), 5.5, 0, Math.PI * 2); ctx.stroke();
  });
  ctx.save(); ctx.translate(mapX(P.x), mapY(P.z)); ctx.rotate(P.heading);
  ctx.fillStyle = '#ff8c50';
  ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
  ctx.restore();

  // Instrument panel.
  const panelY = H - 118, r = 52;
  ctx.fillStyle = 'rgba(22,16,34,0.66)';
  ctx.beginPath(); ctx.roundRect(W / 2 - 372, panelY - 66, 744, 132, 20); ctx.fill();
  dial(W / 2 - 288, panelY, r, 'KNOTS', P.speed, 0, 220, (v) => String(Math.round(v)), 185);
  horizon(W / 2 - 144, panelY, r);
  dial(W / 2, panelY, r, 'ALT FT', Math.max(0, P.y * 3.281), 0, 4000, (v) => String(Math.round(v / 10) * 10));
  dial(W / 2 + 144, panelY, r, 'VS FPM', clamp(P.vs * 197, -2000, 2000), -2000, 2000, (v) => (v > 0 ? '+' : '') + Math.round(v / 100) * 100);
  // Throttle quadrant + gear/flap lamps.
  const tx = W / 2 + 252;
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.beginPath(); ctx.roundRect(tx, panelY - 48, 22, 96, 8); ctx.fill();
  const th = ctx.createLinearGradient(0, panelY + 48, 0, panelY - 48);
  th.addColorStop(0, '#6ee6a0'); th.addColorStop(0.7, '#ffd166'); th.addColorStop(1, '#ff6b5e');
  ctx.fillStyle = th;
  ctx.beginPath(); ctx.roundRect(tx, panelY + 48 - P.throttle * 96, 22, P.throttle * 96, 8); ctx.fill();
  ctx.fillStyle = '#fff3da'; ctx.font = '800 13px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('THR', tx + 11, panelY + 66);
  ctx.fillText(`${Math.round(P.throttle * 100)}%`, tx + 11, panelY - 58);
  const lamp = (x, y, on, text, col) => {
    ctx.fillStyle = on ? col : 'rgba(255,255,255,0.16)';
    ctx.beginPath(); ctx.roundRect(x, y, 62, 24, 7); ctx.fill();
    ctx.fillStyle = on ? '#241b30' : 'rgba(255,240,214,0.6)';
    ctx.font = '800 12px system-ui, sans-serif'; ctx.fillText(text, x + 31, y + 16);
  };
  lamp(W / 2 + 292, panelY - 48, P.gear, 'GEAR', '#6ee6a0');
  lamp(W / 2 + 292, panelY - 16, P.flaps > 0, `FLAP ${P.flaps}`, '#ffd166');
  lamp(W / 2 + 292, panelY + 16, !P.onGround && P.speed < 58 - P.flaps * 6, 'STALL', '#ff6b5e');

  // Warnings and the running message line.
  const agl = P.y - terrainH(P.x, P.z);
  if (!P.onGround && agl < 55 && P.vs < -4 && G.mode === 'fly' && (t % 0.8) < 0.5) {
    ctx.fillStyle = '#ff6b5e'; ctx.font = '900 30px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('⚠ PULL UP', W / 2, 128);
  }
  if (G.msgT > 0 && G.message) {
    ctx.font = '700 20px system-ui, sans-serif'; ctx.textAlign = 'center';
    const w = ctx.measureText(G.message).width + 44;
    ctx.fillStyle = 'rgba(22,16,34,0.72)';
    ctx.beginPath(); ctx.roundRect(W / 2 - w / 2, H - 222, w, 40, 20); ctx.fill();
    ctx.fillStyle = '#fff3da'; ctx.fillText(G.message, W / 2, H - 195);
  }
  if (G.flash > 0) { ctx.fillStyle = `rgba(255,209,102,${G.flash * 0.16})`; ctx.fillRect(0, 0, W, H); }
}

// ---- screens ---------------------------------------------------------------
function panel(w, h) {
  ctx.fillStyle = 'rgba(24,15,38,0.78)';
  ctx.beginPath(); ctx.roundRect(W / 2 - w / 2, H / 2 - h / 2, w, h, 26); ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,110,0.5)'; ctx.lineWidth = 2; ctx.stroke();
}
function drawScreens(t) {
  ctx.textAlign = 'center';
  if (G.mode === 'title') {
    ctx.fillStyle = 'rgba(24,12,34,0.34)'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffd166'; ctx.font = '900 84px system-ui, sans-serif';
    ctx.shadowColor = 'rgba(255,120,50,0.65)'; ctx.shadowBlur = 34;
    ctx.fillText('EMBERWING', W / 2, H * 0.2);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff3da'; ctx.font = '700 30px system-ui, sans-serif';
    ctx.fillText('C A N Y O N   R U N', W / 2, H * 0.2 + 46);
    ctx.font = '600 19px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,243,218,0.94)';
    ctx.fillText('Take off at golden hour, thread 8 rings down the river canyon,', W / 2, H * 0.2 + 92);
    ctx.fillText('then land her gently on the far runway.', W / 2, H * 0.2 + 120);
    const pulse = 0.72 + Math.sin(t * 3.4) * 0.28;
    ctx.fillStyle = `rgba(255,209,102,${pulse})`; ctx.font = '900 27px system-ui, sans-serif';
    ctx.fillText('Press ENTER to fly', W / 2, H * 0.86);
    ctx.fillStyle = 'rgba(255,243,218,0.88)'; ctx.font = '600 16px system-ui, sans-serif';
    ctx.fillText('Arrows / WASD fly · Shift & Ctrl throttle · G gear · F flaps · C camera · H help', W / 2, H * 0.86 + 34);
    if (G.best) ctx.fillText(`Best score ${G.best}`, W / 2, H * 0.86 + 62);
  } else if (G.mode === 'help' || G.mode === 'pause') {
    panel(620, 470);
    ctx.fillStyle = '#ffd166'; ctx.font = '900 38px system-ui, sans-serif';
    ctx.fillText(G.mode === 'help' ? 'How to fly' : 'Paused', W / 2, H / 2 - 168);
    ctx.fillStyle = '#fff3da'; ctx.font = '600 19px system-ui, sans-serif'; ctx.textAlign = 'left';
    const lines = [
      'Shift / E — throttle up      Ctrl / Q — throttle down',
      '↑ ↓ or W S — nose down / pull up to climb',
      '← → or A D — bank left / right (mouse steers too)',
      'G — landing gear      F — flaps      B — brakes',
      'C — chase / cockpit camera      M — mute      R — restart',
      '',
      'Rotate at 65 kt. Rings score more through the centre.',
      'Land slow, flat and gear-down on the far runway:',
      'gentle touchdowns and a fast clock pay bonus points.',
      'Below ~54 kt she stalls — lower the nose, add power.',
    ];
    lines.forEach((l, i) => ctx.fillText(l, W / 2 - 262, H / 2 - 112 + i * 31));
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffd166'; ctx.font = '800 19px system-ui, sans-serif';
    ctx.fillText('P or Esc to resume', W / 2, H / 2 + 196);
  } else if (G.mode === 'win' || G.mode === 'crash') {
    panel(640, 380);
    ctx.font = '64px system-ui, sans-serif';
    ctx.fillText(G.mode === 'win' ? '🛬' : '💥', W / 2, H / 2 - 104);
    ctx.fillStyle = G.mode === 'win' ? '#6ee6a0' : '#ff8c7a'; ctx.font = '900 42px system-ui, sans-serif';
    ctx.fillText(G.verdict, W / 2, H / 2 - 38);
    ctx.fillStyle = '#fff3da'; ctx.font = '600 20px system-ui, sans-serif';
    ctx.fillText(G.detail, W / 2, H / 2 + 4);
    ctx.fillStyle = '#ffd166'; ctx.font = '900 46px system-ui, sans-serif';
    ctx.fillText(`SCORE ${G.score}`, W / 2, H / 2 + 66);
    ctx.fillStyle = 'rgba(255,243,218,0.9)'; ctx.font = '600 17px system-ui, sans-serif';
    ctx.fillText(`Rings ${RINGS.filter((r) => r.done).length}/${RINGS.length} · Time ${fmtTime(G.time)} · Best ${Math.max(G.best, G.score)}`, W / 2, H / 2 + 102);
    ctx.fillStyle = '#ffd166'; ctx.font = '900 22px system-ui, sans-serif';
    ctx.fillText('Press ENTER to fly again', W / 2, H / 2 + 150);
  }
}

// ---- staged screenshots (?shot=cover|landing|win) --------------------------
function stageShot() {
  if (!SHOT) return;
  if (SHOT === 'cover') {
    reset(true);
    Object.assign(P, { x: RINGS[1].x - 95, y: RINGS[1].y + 18, z: RINGS[1].z - 430, heading: 0.06, pitch: 0.05, roll: -0.22, speed: 132, throttle: 0.78, vs: 3.4 });
    RINGS[0].done = true; G.rings = 1; G.score = 1480; G.time = 74;
    say('Ring 1 of 8  +1480', 99);
  } else if (SHOT === 'landing') {
    reset(true);
    RINGS.forEach((r) => { r.done = true; });
    Object.assign(P, { x: RUNWAY_B.x + 62, y: 72, z: RUNWAY_B.z0 - 540, heading: -0.01, pitch: -0.06, roll: 0.1, speed: 84, throttle: 0.34, gear: true, flaps: 2, vs: -3.1 });
    G.rings = 8; G.score = 9640; G.time = 168;
    say('All rings! Land on the far runway — gear down, slow and gentle.', 99);
  } else if (SHOT === 'win') {
    reset(true);
    RINGS.forEach((r) => { r.done = true; });
    Object.assign(P, { x: RUNWAY_B.x, y: 3, z: RUNWAY_B.z0 + 420, speed: 0, throttle: 0, gear: true, flaps: 2, onGround: true });
    G.rings = 8; G.score = 12180; G.time = 183; G.mode = 'win';
    G.verdict = 'Feather landing';
    G.detail = 'Landing +820 · time bonus +750 · 3:03 on the clock';
  }
}

// ---- main loop -------------------------------------------------------------
reset();
stageShot();
let last = performance.now(), simT = SHOT ? 12.4 : 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!SHOT) simT += dt;
  if (G.mode === 'fly' && !SHOT) step(dt);
  else if (G.mode === 'fly' && SHOT) { P.prop += dt * 30; }
  updateCamera(simT);
  ctx.save();
  if (G.shake > 0 && !SHOT) ctx.translate((Math.random() - 0.5) * G.shake * 14, (Math.random() - 0.5) * G.shake * 10);
  drawSky(simT);
  drawTerrain();
  drawRunway(RUNWAY_A, 'EMBER STRIP');
  drawRunway(RUNWAY_B, 'FAR RUNWAY');
  drawProps();
  drawRings(simT);
  drawClouds(simT);
  drawParticles(SHOT ? 0 : dt);
  drawPlane(simT);
  ctx.restore();
  drawHUD(simT);
  drawScreens(simT);
}
requestAnimationFrame(frame);
