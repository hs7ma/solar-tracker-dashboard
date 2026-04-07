/* ================================================
   Solar Tracker Dashboard — app.js
   ================================================ */

const FIREBASE_URL =
  'https://solar-tracker-14418-default-rtdb.europe-west1.firebasedatabase.app/station1.json';

const POLL_INTERVAL = 2000;   // ms (matches firmware sendInterval)
const GAUGE_ARC     = 353.43; // arc length in px (r=75, 270°)

/* ---------- State ---------- */
let currentMode  = null;
let pollTimer    = null;
let virtualPhase = Math.PI * 0.2; // start at "morning" in simulation
let energyWh     = 0;
let updateCount  = 0;

/* ================================================
   MODE MANAGEMENT
   ================================================ */
function setMode(mode) {
  currentMode = mode;

  // Button highlight
  document.getElementById('btn-virtual').classList.toggle('active', mode === 'virtual');
  document.getElementById('btn-real'   ).classList.toggle('active', mode === 'real'   );

  // Banner
  const banner     = document.getElementById('mode-banner');
  const bannerText = document.getElementById('mode-banner-text');
  const modeDisp   = document.getElementById('mode-display');

  if (mode === 'virtual') {
    banner.className    = 'mode-banner virtual';
    bannerText.textContent = '⚪ وضع افتراضي — البيانات محاكاة ولا تعكس القراءات الحقيقية';
    modeDisp.textContent   = 'افتراضي';
  } else {
    banner.className    = 'mode-banner real';
    bannerText.textContent = '🟢 وضع حقيقي — البيانات مباشرة من Firebase';
    modeDisp.textContent   = 'حقيقي (Firebase)';
  }

  // Clear old timer
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }

  if (mode === 'real') {
    setStatus('connecting');
    fetchRealData();
    pollTimer = setInterval(fetchRealData, POLL_INTERVAL);
  } else {
    setStatus('virtual');
    tickVirtual();
    pollTimer = setInterval(tickVirtual, POLL_INTERVAL);
  }
}

/* ================================================
   REAL MODE — Firebase polling
   ================================================ */
async function fetchRealData() {
  try {
    const res = await fetch(FIREBASE_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const raw = await res.json();

    // Guard: if mode switched during await, abort
    if (currentMode !== 'real') return;

    if (!raw || typeof raw.voltage === 'undefined') {
      setStatus('connecting');
      setText('status-text', 'في انتظار البيانات...');
      return;
    }

    const data = {
      voltage:   parseFloat(raw.voltage)  || 0,
      current:   parseFloat(raw.current)  || 0,
      power:     parseFloat(raw.power)    || 0,
      panAngle:  parseInt(raw.panAngle)   || 90,
      tiltAngle: parseInt(raw.tiltAngle)  || 90,
      ldrTL:     parseInt(raw.ldrTL)      || 0,
      ldrTR:     parseInt(raw.ldrTR)      || 0,
      ldrBL:     parseInt(raw.ldrBL)      || 0,
      ldrBR:     parseInt(raw.ldrBR)      || 0,
    };

    setStatus('connected');
    updateUI(data);

  } catch (err) {
    if (currentMode !== 'real') return;
    console.error('Firebase error:', err);
    setStatus('error');
  }
}

/* ================================================
   VIRTUAL MODE — simulation
   ================================================ */
function tickVirtual() {
  virtualPhase += 0.025; // ~1.43° per tick → full day ≈ 251 ticks ≈ 502 s
  const data = generateVirtual();

  // Accumulate energy: P(W) × Δt(h) = Wh
  energyWh += data.power * (POLL_INTERVAL / 3_600_000);

  setStatus('virtual');
  updateUI(data);
}

function generateVirtual() {
  const t = virtualPhase;

  // sunFactor: 0 at night, 1 at peak noon  (positive half of sin)
  const raw = Math.sin(t);
  const sunFactor = Math.max(0, raw * 0.9 + Math.sin(t * 2) * 0.1);
  const sun = Math.min(1, Math.max(0, sunFactor));

  // Realistic noise
  const n = () => (Math.random() - 0.5);

  const voltage = Math.max(0, 11.8 + sun * 4.4 + n() * 0.35);
  const current = Math.max(0, sun * 4.8       + n() * 0.25);
  const power   = voltage * current;

  // Pan sweeps E→W over the day cycle
  const dayProgress = (Math.sin(t / 2) + 1) / 2; // 0..1 over ~half cycle
  const panAngle  = Math.round(10  + dayProgress * 160);
  const tiltAngle = Math.round(20  + sun * 110);

  // LDR: brighter cells toward "sun direction"
  // When sun is on left (panAngle low) → TL/BL brighter
  // When sun is high (tiltAngle high) → TL/TR brighter
  const panNorm  = (panAngle  - 10)  / 160; // 0=left, 1=right
  const tiltNorm = (tiltAngle - 20)  / 110; // 0=bottom, 1=top
  const base     = 500 + sun * 2500;
  const sp       = 700;

  const ldrTL = Math.max(0, Math.round(base + sp * (1 - panNorm) * tiltNorm       + n() * 120));
  const ldrTR = Math.max(0, Math.round(base + sp * panNorm       * tiltNorm       + n() * 120));
  const ldrBL = Math.max(0, Math.round(base + sp * (1 - panNorm) * (1 - tiltNorm) + n() * 120));
  const ldrBR = Math.max(0, Math.round(base + sp * panNorm       * (1 - tiltNorm) + n() * 120));

  return {
    voltage:  parseFloat(voltage.toFixed(2)),
    current:  parseFloat(current.toFixed(2)),
    power:    parseFloat(power.toFixed(2)),
    panAngle, tiltAngle,
    ldrTL, ldrTR, ldrBL, ldrBR,
  };
}

/* ================================================
   UI UPDATES
   ================================================ */
function updateUI(data) {
  // Gauges
  setGauge('voltage-arc', 'voltage-val', data.voltage, 20);
  setGauge('current-arc', 'current-val', data.current, 10);
  setPower(data.power);

  // Angles
  setAngleBar('pan-bar',  data.panAngle,  180);
  setAngleBar('tilt-bar', data.tiltAngle, 180);
  setText('pan-angle',  data.panAngle);
  setText('tilt-angle', data.tiltAngle);

  // LDR
  const maxLDR = Math.max(data.ldrTL, data.ldrTR, data.ldrBL, data.ldrBR, 1);
  setLDR('ldr-tl', 'ldr-tl-bar', 'ldr-tl-val', data.ldrTL, maxLDR);
  setLDR('ldr-tr', 'ldr-tr-bar', 'ldr-tr-val', data.ldrTR, maxLDR);
  setLDR('ldr-bl', 'ldr-bl-bar', 'ldr-bl-val', data.ldrBL, maxLDR);
  setLDR('ldr-br', 'ldr-br-bar', 'ldr-br-val', data.ldrBR, maxLDR);

  // Stats
  setText('energy-wh',    energyWh.toFixed(3) + ' Wh');
  setText('last-update',  new Date().toLocaleTimeString('ar-SA'));
  setText('update-count', ++updateCount);
}

/* ---- Helpers ---- */

function setGauge(arcId, valId, value, maxVal) {
  const pct    = Math.min(1, Math.max(0, value / maxVal));
  const offset = GAUGE_ARC * (1 - pct);

  const arc = document.getElementById(arcId);
  if (arc) arc.style.strokeDashoffset = offset;

  const valEl = document.getElementById(valId);
  if (valEl) {
    valEl.textContent = value.toFixed(2);
    flash(valEl);
  }
}

function setPower(power) {
  const pct = Math.min(100, (power / 100) * 100);

  const bar = document.getElementById('power-bar');
  if (bar) bar.style.width = pct + '%';

  const valEl = document.getElementById('power-val');
  if (valEl) {
    valEl.textContent = power.toFixed(2);
    flash(valEl);
  }
}

function setAngleBar(barId, angle, maxAngle) {
  const bar = document.getElementById(barId);
  if (bar) bar.style.width = `${(angle / maxAngle) * 100}%`;
}

function setLDR(cellId, barId, valId, value, maxLDR) {
  const pct = value / maxLDR;

  const cell = document.getElementById(cellId);
  if (cell) {
    cell.style.background   = `rgba(245,158,11,${(pct * 0.45 + 0.03).toFixed(2)})`;
    cell.style.borderColor  = `rgba(245,158,11,${(pct * 0.75 + 0.1 ).toFixed(2)})`;
    cell.style.boxShadow    = pct > 0.65
      ? `0 0 14px rgba(245,158,11,${(pct * 0.5).toFixed(2)})`
      : 'none';
  }

  const bar = document.getElementById(barId);
  if (bar) bar.style.width = `${(pct * 100).toFixed(1)}%`;

  const val = document.getElementById(valId);
  if (val) val.textContent = value.toLocaleString();
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function flash(el) {
  el.classList.remove('value-updated');
  void el.offsetWidth; // force reflow
  el.classList.add('value-updated');
}

/* ================================================
   STATUS
   ================================================ */
function setStatus(status) {
  const dot  = document.getElementById('status-dot');
  const text = document.getElementById('status-text');

  dot.className = 'status-dot ' + status;

  const labels = {
    connected:  'متصل بـ Firebase',
    connecting: 'جاري الاتصال...',
    error:      'خطأ في الاتصال',
    virtual:    'وضع محاكاة',
  };
  text.textContent = labels[status] || status;
}

/* ================================================
   RESET ENERGY
   ================================================ */
function resetEnergy() {
  energyWh = 0;
  setText('energy-wh', '0.000 Wh');
}

/* ================================================
   INIT
   ================================================ */
document.addEventListener('DOMContentLoaded', () => {
  setMode('virtual');
});
