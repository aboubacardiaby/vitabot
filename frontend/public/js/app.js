// ======================== CONFIG ========================
const API_BASE = '/api/v1';

// ======================== STATE ========================
let authToken = sessionStorage.getItem('vitabot_token') || null;
let currentPatientId = null;
let latestVitalRecord = null;
let latestAnalysisData = null;
let pollingTimers = {};
let ecgStarted = false;

// ======================== API CLIENT ========================
const api = {
  async request(method, path, body = null) {
    const opts = {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {}),
      },
    };
    if (body) opts.body = JSON.stringify(body);
    try {
      const resp = await fetch(API_BASE + path, opts);
      if (resp.status === 401 && path !== '/auth/login') {
        // Only show "session expired" if we were authenticated.
        // authToken is cleared by showLogin(), so any subsequent in-flight
        // 401s (e.g. concurrent background calls) won't overwrite the
        // "Invalid credentials" error the user is looking at.
        if (authToken) showLogin('Session expired. Please log in again.');
        return null;
      }
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: 'Unknown error' }));
        throw new Error(err.detail || `HTTP ${resp.status}`);
      }
      setApiStatus(true);
      return resp.status === 204 ? null : resp.json();
    } catch (err) {
      if (err instanceof TypeError) {
        setApiStatus(false);
        addLog('API unreachable — check server', 'warn');
        return null;
      }
      throw err;
    }
  },
  get:   (path)        => api.request('GET',   path),
  post:  (path, body)  => api.request('POST',  path, body),
  patch: (path, body)  => api.request('PATCH', path, body),
};

function setApiStatus(online) {
  const el = document.getElementById('apiStatusVal');
  if (!el) return;
  el.textContent = online ? 'Connected' : 'Offline';
  el.className = 'val ' + (online ? 'ok' : 'warn');
}

// ======================== AUTH ========================
function showLogin(msg = '') {
  clearAllPolling();
  authToken = null;
  sessionStorage.removeItem('vitabot_token');
  const overlay = document.getElementById('loginOverlay');
  overlay.style.display = 'flex';
  const errEl = document.getElementById('loginError');
  if (msg) { errEl.textContent = msg; errEl.style.display = 'block'; }
  else { errEl.style.display = 'none'; }
}

function hideLogin() {
  document.getElementById('loginOverlay').style.display = 'none';
  document.getElementById('loginError').style.display = 'none';
}

async function doLogin() {
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errEl    = document.getElementById('loginError');
  const btn      = document.getElementById('loginBtn');
  errEl.style.display = 'none';

  if (!username || !password) {
    errEl.textContent = 'Username and password are required.';
    errEl.style.display = 'block';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Authenticating\u2026';
  try {
    const data = await api.request('POST', '/auth/login', { username, password });
    if (!data) { btn.disabled = false; btn.textContent = 'Sign In'; return; }
    authToken = data.access_token;
    sessionStorage.setItem('vitabot_token', authToken);
    hideLogin();
    await initDashboard();
  } catch (err) {
    errEl.textContent = err.message || 'Authentication failed.';
    errEl.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Sign In';
  }
}

function doLogout() {
  addLog('User logged out', 'warn');
  setTimeout(() => showLogin(), 300);
}

// ── Theme / skin ─────────────────────────────────────────────────────────────
function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function setSkin(name, silent = false) {
  document.documentElement.setAttribute('data-theme', name === 'daylight' ? 'light' : '');
  const mid = document.getElementById('skin-midnight');
  const day = document.getElementById('skin-daylight');
  if (mid) mid.classList.toggle('active', name === 'midnight');
  if (day) day.classList.toggle('active', name === 'daylight');
  if (!silent) localStorage.setItem('vitabot_skin', name);
}

function initTheme() {
  const saved = localStorage.getItem('vitabot_skin') || 'midnight';
  setSkin(saved, true);
}

// Enter key wiring
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  // Sign-in
  document.getElementById('loginUsername').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('loginPassword').focus();
  });
  document.getElementById('loginPassword').addEventListener('keydown', e => {
    if (e.key === 'Enter') doLogin();
  });
  // Register — Enter on last field submits, others advance focus
  const regFields = ['reg-fullname','reg-username','reg-email','reg-password','reg-dept','reg-license'];
  regFields.forEach((id, i) => {
    document.getElementById(id).addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      if (i < regFields.length - 1) document.getElementById(regFields[i + 1]).focus();
      else doRegister();
    });
  });

  // Enter to submit patient modals
  ['ap-mrn','ap-first','ap-last','ap-dob','ap-ward','ap-bed'].forEach(id => {
    document.getElementById(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') submitAddPatient();
    });
  });
  ['ep-ward','ep-bed'].forEach(id => {
    document.getElementById(id).addEventListener('keydown', e => {
      if (e.key === 'Enter') submitEditPatient();
    });
  });

  // ESC to close any open modal
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    ['addPatientModal','editPatientModal','dischargeModal'].forEach(id => {
      const el = document.getElementById(id);
      if (el && el.style.display !== 'none') closeModal(id);
    });
    const recModal = document.getElementById('patientRecordsModal');
    if (recModal && recModal.style.display !== 'none') closePatientRecords();
    const audModal = document.getElementById('auditTrailModal');
    if (audModal && audModal.style.display !== 'none') closeAuditTrail();
    const medModal = document.getElementById('medLogModal');
    if (medModal && medModal.style.display !== 'none') closeMedLog();
    const trendMod = document.getElementById('trendModal');
    if (trendMod && trendMod.style.display !== 'none') closeTrendAnalysis();
    const rvMod = document.getElementById('recordVitalsModal');
    if (rvMod && rvMod.style.display !== 'none') closeRecordVitals();
  });

  if (!ecgStarted) { ecgStarted = true; animateECG(); }

  if (authToken) {
    initDashboard();
  } else {
    showLogin();
  }
});

// ======================== DASHBOARD INIT ========================
async function initDashboard() {
  addLog('Dashboard session started', 'ok');
  await loadPatients();
  await loadRobotStatus();
  startGlobalPolling();
}

// ======================== PATIENTS ========================
async function loadPatients() {
  const patients = await api.get('/patients?page_size=50');
  if (!patients) return;

  const queueEl = document.getElementById('patientQueue');
  queueEl.innerHTML = '';

  if (patients.length === 0) {
    queueEl.innerHTML = '<div class="empty-state">No active patients.<br>Use \uFF0B Register Patient above.</div>';
    return;
  }

  for (const p of patients) {
    const item = document.createElement('div');
    item.className = 'patient-item';
    item.dataset.patientId = p.id;
    item.innerHTML = `
      <div class="patient-item-top">
        <div class="p-name" id="pname-${p.id}">${p.sex} \u00B7 ${p.ward || 'No Ward'} \u00B7 Bed ${p.bed_number || '?'}</div>
        <div class="patient-actions">
          <button class="p-action-btn" title="Edit patient" onclick="event.stopPropagation();openEditPatientModal('${p.id}')">&#x270F;</button>
          <button class="p-action-btn p-discharge" title="Discharge patient" onclick="event.stopPropagation();confirmDischarge('${p.id}')">&#x2B1B;</button>
        </div>
        <div class="alert-dot ok" id="pdot-${p.id}"></div>
      </div>
      <div class="p-meta">${p.ward || '\u2014'} \u00B7 Bed ${p.bed_number || '\u2014'} \u00B7 ${p.consent_signed ? 'Consent \u2713' : 'No consent'}</div>
    `;
    item.addEventListener('click', () => selectPatient(p.id, item));
    queueEl.appendChild(item);
  }

  // Auto-select first if none active
  if (!currentPatientId && patients.length > 0) {
    const firstItem = queueEl.querySelector('.patient-item');
    await selectPatient(patients[0].id, firstItem);
  }
}

async function selectPatient(patientId, itemEl) {
  document.querySelectorAll('.patient-item').forEach(p => p.classList.remove('active'));
  if (itemEl) itemEl.classList.add('active');

  if (currentPatientId === patientId) return;
  currentPatientId = patientId;
  clearPatientPolling();

  // Reset vitals to dashes while loading
  ['hr','spo2','temp','rr','glu','map','pain'].forEach(k => {
    const el = document.getElementById('val-'+k);
    if (el) el.textContent = '\u2014';
  });
  document.getElementById('val-bp').textContent = '\u2014/\u2014';

  // Fetch PHI detail
  try {
    const detail = await api.get(`/patients/${patientId}`);
    if (detail) {
      const fullName = `${detail.first_name} ${detail.last_name}`;
      document.getElementById('patientName').textContent = fullName;
      document.getElementById('patientMeta').textContent =
        `\u2022 ${detail.sex} \u00B7 ${detail.ward || '\u2014'} \u00B7 Bed ${detail.bed_number || '\u2014'} \u00B7 MRN: ${detail.mrn}`;
      const nameEl = document.getElementById('pname-' + patientId);
      if (nameEl) nameEl.textContent = `${detail.last_name}, ${detail.first_name}`;
      addLog(`Accessed patient: ${fullName}`, 'ok');
    }
  } catch (err) {
    addLog('Failed to load patient detail: ' + err.message, 'warn');
  }

  // Load initial data in parallel
  await Promise.all([
    loadLatestVitals(patientId),
    loadLatestAnalysis(patientId),
    loadAlerts(patientId),
  ]);

  startPatientPolling(patientId);
}

// ======================== VITALS STATE ========================
const vitals = {
  hr:   { val: 72,  min: 55,  max: 110, step: 1.2,  decimals: 0 },
  spo2: { val: 98,  min: 94,  max: 100, step: 0.2,  decimals: 0 },
  temp: { val: 98.6,min: 97.0,max: 99.8,step: 0.08, decimals: 1 },
  rr:   { val: 16,  min: 12,  max: 22,  step: 0.3,  decimals: 0 },
  glu:  { val: 100, min: 70,  max: 140, step: 1.5,  decimals: 0 },
  map:  { val: 90,  min: 70,  max: 110, step: 1.2,  decimals: 0 },
  pain: { val: 0,   min: 0,   max: 4,   step: 0.1,  decimals: 0 },
  // Tracked separately for BP display (no matching DOM val-sys / val-dia)
  sys:  { val: 120, min: 90,  max: 160, step: 1.5,  decimals: 0 },
  dia:  { val: 80,  min: 60,  max: 100, step: 1.0,  decimals: 0 },
};

const history = {};
Object.keys(vitals).forEach(k => {
  history[k] = [];
  for (let i = 0; i < 30; i++) history[k].push(vitals[k].val);
});

// ======================== VITALS LOADING ========================
async function loadLatestVitals(patientId) {
  const records = await api.get(`/vitals/patient/${patientId}?limit=1`);
  if (!records || records.length === 0) {
    addLog('No vitals on record for this patient', '');
    return;
  }
  latestVitalRecord = records[0];
  seedVitalsFromRecord(latestVitalRecord);

  // Load trend for sparklines
  const trend = await api.get(`/vitals/patient/${patientId}/trend?hours=2`);
  if (trend && trend.length > 1) seedHistoryFromTrend(trend);

  addLog(`Vitals loaded (${new Date(latestVitalRecord.recorded_at).toLocaleTimeString()})`, 'ok');
  updateVitalsDisplay();
}

function seedVitalsFromRecord(record) {
  const map = {
    hr:   record.heart_rate,
    spo2: record.spo2,
    temp: record.body_temp_f,
    rr:   record.respiratory_rate,
    glu:  record.blood_glucose,
    map:  record.mean_arterial_pressure,
    pain: record.pain_score,
  };
  for (const [k, v] of Object.entries(map)) {
    if (v != null) {
      vitals[k].val  = v;
      vitals[k].min  = Math.max(0, v * 0.94);
      vitals[k].max  = v * 1.06;
      history[k][history[k].length - 1] = v;
    }
  }
  // BP: seed systolic/diastolic into simulation state
  if (record.systolic_bp != null) {
    vitals.sys.val = record.systolic_bp;
    vitals.sys.min = Math.max(60, record.systolic_bp * 0.94);
    vitals.sys.max = record.systolic_bp * 1.06;
  }
  if (record.diastolic_bp != null) {
    vitals.dia.val = record.diastolic_bp;
    vitals.dia.min = Math.max(40, record.diastolic_bp * 0.94);
    vitals.dia.max = record.diastolic_bp * 1.06;
  }
  // Derive MAP from real systolic/diastolic when available
  if (record.systolic_bp != null && record.diastolic_bp != null) {
    const realMap = record.diastolic_bp + (record.systolic_bp - record.diastolic_bp) / 3;
    vitals.map.val = realMap;
    vitals.map.min = Math.max(50, realMap * 0.94);
    vitals.map.max = realMap * 1.06;
  }
}

function seedHistoryFromTrend(trend) {
  const fieldMap = { hr: 'heart_rate', spo2: 'spo2', temp: 'body_temp_f', rr: 'respiratory_rate' };
  for (const [key, field] of Object.entries(fieldMap)) {
    const vals = trend.map(t => t[field]).filter(v => v != null);
    if (vals.length < 2) continue;
    history[key] = [];
    while (history[key].length < 30 - vals.length) history[key].push(vals[0]);
    vals.forEach(v => history[key].push(v));
  }
}

// ======================== VITALS DISPLAY ========================
function classifyCard(id, val) {
  const card = document.getElementById('card-' + id);
  if (!card) return;
  let cls = 'ok';
  if (id === 'hr')   { if (val > 120 || val < 50) cls = 'crit'; else if (val > 100 || val < 60) cls = 'warn'; }
  if (id === 'spo2') { if (val < 90) cls = 'crit'; else if (val < 95) cls = 'warn'; }
  if (id === 'temp') { if (val > 103 || val < 96)  cls = 'crit'; else if (val > 100.4 || val < 97) cls = 'warn'; }
  if (id === 'map')  { if (val > 120 || val < 60)  cls = 'crit'; else if (val > 105 || val < 70) cls = 'warn'; }
  if (id === 'rr')   { if (val > 30 || val < 8)    cls = 'crit'; else if (val > 20 || val < 12) cls = 'warn'; }
  card.className = 'vital-card ' + cls;
}

function classifyBpCard(systolic) {
  const card = document.getElementById('card-bp');
  if (!card) return;
  let cls = 'ok';
  if (systolic > 180 || systolic < 80) cls = 'crit';
  else if (systolic > 140 || systolic < 90) cls = 'warn';
  card.className = 'vital-card ' + cls;
}

function getTrend(id) {
  const h = history[id];
  if (!h || h.length < 10) return 'stable';
  const recent = h.slice(-4).reduce((a, b) => a + b, 0) / 4;
  const older  = h.slice(-10, -4).reduce((a, b) => a + b, 0) / 6;
  const delta  = (recent - older) / (Math.abs(older) || 1);
  if (delta >  0.012) return 'up';
  if (delta < -0.012) return 'down';
  return 'stable';
}

function drawSparkline(id, data) {
  const canvas = document.getElementById('spark-' + id);
  if (!canvas) return;
  const dpr  = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const w    = Math.max(1, rect.width - 32);
  const h    = 32;
  canvas.width  = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width  = w + 'px';
  canvas.style.height = h + 'px';
  const ctx   = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const mn    = Math.min(...data);
  const mx    = Math.max(...data);
  const range = mx - mn || 1;
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  data.forEach((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = h - ((v - mn) / range) * (h - 4) - 2;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(0,168,160,0.5)');
  grad.addColorStop(1, 'rgba(0,210,200,0.9)');
  ctx.strokeStyle = grad;
  ctx.lineWidth   = 1.5;
  ctx.stroke();
}

function updateVitalsDisplay() {
  if (!currentPatientId) return;

  Object.keys(vitals).forEach(k => {
    const v = vitals[k];
    // Gentle simulation between API refreshes
    v.val += (Math.random() - 0.48) * v.step * 0.25;
    v.val  = Math.max(v.min, Math.min(v.max, v.val));
    history[k].push(v.val);
    if (history[k].length > 30) history[k].shift();

    const el = document.getElementById('val-' + k);
    if (el) el.textContent = v.decimals > 0 ? v.val.toFixed(v.decimals) : Math.round(v.val);
    classifyCard(k, v.val);
    drawSparkline(k, history[k]);

    const tEl = document.getElementById('trend-' + k);
    if (tEl) {
      const t = getTrend(k);
      tEl.className = 'vital-trend trend-' + (t === 'up' ? 'up' : t === 'down' ? 'down' : 'stable');
      tEl.textContent = t === 'up' ? '\u2191' : t === 'down' ? '\u2193' : '\u2192';
    }
  });

  // BP: sys/dia are already simulated by the loop above; just render them
  const bpEl = document.getElementById('val-bp');
  if (bpEl) {
    bpEl.textContent = Math.round(vitals.sys.val) + '/' + Math.round(vitals.dia.val);
    classifyBpCard(vitals.sys.val);
  }

  // ECG meta
  const rhythm = latestVitalRecord?.rhythm_label || 'Sinus Rhythm';
  const qrs    = latestVitalRecord?.qrs_duration_ms != null ? latestVitalRecord.qrs_duration_ms + 'ms' : '\u2014';
  const qtc    = latestVitalRecord?.qtc_ms != null ? latestVitalRecord.qtc_ms + 'ms' : '\u2014';
  document.getElementById('ecgMeta').textContent =
    `Rate: ${Math.round(vitals.hr.val)} bpm \u00B7 Rhythm: ${rhythm} \u00B7 QRS: ${qrs} \u00B7 QTc: ${qtc}`;
}

// ======================== AI ANALYSIS ========================
async function loadLatestAnalysis(patientId) {
  const analyses = await api.get(`/analyses/patient/${patientId}?limit=1`);
  if (!analyses || analyses.length === 0) {
    document.getElementById('diagnosisList').innerHTML =
      '<div class="empty-state" style="text-align:left;padding:0">No AI analysis available yet. Submit vitals to generate one.</div>';
    return;
  }
  latestAnalysisData = analyses[0];
  renderAnalysis(latestAnalysisData);
}

function renderAnalysis(analysis) {
  const t = new Date(analysis.generated_at).toLocaleTimeString();
  const pct = Math.round(analysis.model_confidence * 100);
  document.getElementById('aiHeaderMeta').innerHTML =
    `Updated ${escHtml(t)} \u2014 <span style="color:var(--teal)">Model confidence: ${pct}%</span>`;

  // Differentials
  const diagList = document.getElementById('diagnosisList');
  diagList.innerHTML = '';

  const confClass   = c => c >= 0.6 ? 'conf-high' : c >= 0.3 ? 'conf-med' : 'conf-low';
  const actionClass = a => a === 'urgent' ? 'action-urgent' : a === 'alert' ? 'action-alert' : 'action-monitor';
  const actionLabel = a => a === 'urgent' ? 'Urgent' : a === 'alert' ? 'Physician Alert' : 'Monitor';

  (analysis.differentials || []).forEach(d => {
    const p = Math.round(d.confidence * 100);
    const item = document.createElement('div');
    item.className = 'diagnosis-item';
    item.innerHTML = `
      <div class="diag-confidence ${confClass(d.confidence)}">${p}%</div>
      <div>
        <div class="diag-name">${escHtml(d.name)}</div>
        <div class="diag-reason">${escHtml(d.reasoning)}</div>
        ${d.evidence_basis ? `<div style="margin-top:4px;font-size:10px;font-family:var(--font-mono);color:var(--text-muted)">${escHtml(d.evidence_basis)}</div>` : ''}
        <div class="confidence-meter">
          <div class="conf-label"><span>Feature weight</span><span>${p}%</span></div>
          <div class="conf-track"><div class="conf-fill" style="width:${p}%"></div></div>
        </div>
      </div>
      <div class="diag-action"><div class="action-badge ${actionClass(d.action)}">${actionLabel(d.action)}</div></div>
    `;
    diagList.appendChild(item);
  });

  if (analysis.differentials.length === 0) {
    diagList.innerHTML = '<div class="empty-state" style="text-align:left;padding:0">No differentials generated.</div>';
  }

  // Feature attributions
  const featTable = document.getElementById('featureTable');
  featTable.innerHTML = '';
  const attrs = Object.entries(analysis.feature_attributions || {})
    .sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (attrs.length > 0) {
    attrs.forEach(([name, weight]) => {
      const p = Math.round(Math.abs(weight) * 100);
      featTable.innerHTML += `
        <div class="feat-name">${escHtml(name)}</div>
        <div class="feat-bar-wrap"><div class="feat-bar" style="width:${p}%"></div></div>
      `;
    });
  } else {
    featTable.innerHTML = '<div class="feat-name" style="color:var(--text-muted)">No attribution data</div><div class="feat-bar-wrap"></div>';
  }

  // Recommendations
  const recoList = document.getElementById('recoList');
  recoList.innerHTML = '';
  (analysis.recommendations || []).forEach(r => {
    recoList.innerHTML += `
      <div class="reco-item">
        <div class="reco-title">${escHtml(r.title)}</div>
        <div class="reco-note">${escHtml(r.detail)}</div>
        ${r.guideline_source ? `<div class="reco-source">Basis: ${escHtml(r.guideline_source)}</div>` : ''}
      </div>
    `;
  });
  if ((analysis.recommendations || []).length === 0) {
    recoList.innerHTML = '<div class="empty-state" style="text-align:left;padding:0;font-family:var(--font-mono)">No recommendations.</div>';
  }
}

// ======================== ALERTS ========================
async function loadAlerts(patientId) {
  const alerts = await api.get(`/alerts?patient_id=${patientId}&limit=20`);
  if (!alerts) return;

  const dot = document.getElementById(`pdot-${patientId}`);
  const crit = alerts.filter(a => a.status === 'pending' && a.severity === 'critical');
  const warn = alerts.filter(a => a.status === 'pending' && a.severity !== 'critical');
  if (dot) {
    if (crit.length > 0)      dot.className = 'alert-dot crit';
    else if (warn.length > 0) dot.className = 'alert-dot warn';
    else                      dot.className = 'alert-dot ok';
  }

  // Log new pending alerts
  alerts.filter(a => a.status === 'pending').slice(0, 3).forEach(a => {
    addLog(`[${a.severity.toUpperCase()}] ${a.title}`, a.severity === 'critical' ? 'warn' : '');
  });
}

async function acknowledgeAlertById(alertId) {
  try {
    await api.post(`/alerts/${alertId}/acknowledge`, { resolution_notes: 'Acknowledged via dashboard' });
    addLog(`Alert acknowledged`, 'ok');
  } catch (err) {
    addLog('Acknowledge failed: ' + err.message, 'warn');
  }
}

// ======================== ROBOT STATUS ========================
async function loadRobotStatus() {
  const robots = await api.get('/robots/status');
  if (!robots || robots.length === 0) return;

  const r = robots[0];
  const subsystems = [
    [r.sensor_ok,      'Sensor Array'],
    [r.ai_engine_ok,   `AI Engine \u00B7 FW ${r.firmware_version || '?'}`],
    [r.encryption_ok,  'Data Encryption'],
    [r.mobility_ok,    'Mobility System'],
  ];

  const container = document.getElementById('robotSubsystems');
  container.innerHTML = '';
  subsystems.forEach(([ok, label]) => {
    const color = ok ? 'var(--green)' : 'var(--red)';
    const div = document.createElement('div');
    div.className = 'nav-item';
    div.innerHTML = `<span style="color:${color}">\u25CF</span>&nbsp; ${escHtml(label)}`;
    container.appendChild(div);
  });

  if (r.battery_pct != null) {
    addLog(`Robot ${escHtml(r.unit_id)} \u2014 battery ${Math.round(r.battery_pct)}%`, 'ok');
  }
}

// ======================== NOTIFY PHYSICIAN ========================
async function triggerAlert() {
  if (!currentPatientId) {
    addLog('No patient selected', 'warn');
    return;
  }
  addLog('Physician notification requested', 'warn');
  const alerts = await api.get(`/alerts?patient_id=${currentPatientId}&status_filter=pending&limit=5`);
  if (alerts && alerts.length > 0) {
    alerts.slice(0, 2).forEach(a => {
      addLog(`Active: [${a.severity.toUpperCase()}] ${a.title}`, 'warn');
    });
  } else {
    addLog('No pending alerts found for this patient', '');
  }
  // Highlight log briefly
  const log = document.getElementById('activityLog');
  if (log.firstChild) {
    log.firstChild.style.background = 'rgba(255,79,106,0.08)';
    setTimeout(() => { if (log.firstChild) log.firstChild.style.background = ''; }, 3000);
  }
}

// ======================== POLLING ========================
function startGlobalPolling() {
  pollingTimers.robots   = setInterval(loadRobotStatus, 30000);
  pollingTimers.patients = setInterval(loadPatients,    60000);
}

function startPatientPolling(patientId) {
  pollingTimers.vitalsDisplay = setInterval(updateVitalsDisplay, 1500);
  pollingTimers.vitalsApi     = setInterval(() => loadLatestVitals(patientId),  8000);
  pollingTimers.analysis      = setInterval(() => loadLatestAnalysis(patientId), 30000);
  pollingTimers.alerts        = setInterval(() => loadAlerts(patientId), 15000);
}

function clearPatientPolling() {
  ['vitalsDisplay', 'vitalsApi', 'analysis', 'alerts'].forEach(k => {
    if (pollingTimers[k]) { clearInterval(pollingTimers[k]); delete pollingTimers[k]; }
  });
}

function clearAllPolling() {
  Object.values(pollingTimers).forEach(t => clearInterval(t));
  pollingTimers = {};
}

// ======================== ACTIVITY LOG ========================
function addLog(msg, cls = '') {
  const log = document.getElementById('activityLog');
  if (!log) return;
  const now  = new Date();
  const time = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
  const item = document.createElement('div');
  item.className = 'log-item';
  item.innerHTML = `<div class="log-time">${time}</div><div class="log-msg ${cls}">${escHtml(msg)}</div>`;
  log.insertBefore(item, log.firstChild);
  while (log.children.length > 25) log.removeChild(log.lastChild);
}

// ======================== ECG WAVEFORM ========================
const ecgCanvas = document.getElementById('ecgCanvas');
const ecgCtx    = ecgCanvas.getContext('2d');
let ecgPhase    = 0;
const ECG_BUFFER = 600;
const ecgData    = new Array(ECG_BUFFER).fill(0);

function ecgSample(phase) {
  const t = phase % 1;
  if (t < 0.05) return -0.05;
  if (t < 0.10) return 0.15 * Math.sin((t - 0.05) / 0.05 * Math.PI);
  if (t < 0.20) return 0;
  if (t < 0.22) return -0.2;
  if (t < 0.25) return 1.0 * Math.sin((t - 0.22) / 0.03 * Math.PI);
  if (t < 0.28) return -0.25 * Math.sin((t - 0.25) / 0.03 * Math.PI);
  if (t < 0.38) return 0;
  if (t < 0.52) return 0.25 * Math.sin((t - 0.38) / 0.14 * Math.PI);
  return 0;
}

function drawECG() {
  const dpr = window.devicePixelRatio || 1;
  const w   = Math.max(1, ecgCanvas.parentElement.offsetWidth - 32);
  const h   = 80;
  ecgCanvas.width  = w * dpr;
  ecgCanvas.height = h * dpr;
  ecgCanvas.style.width  = w + 'px';
  ecgCanvas.style.height = h + 'px';
  ecgCtx.scale(dpr, dpr);

  ecgCtx.strokeStyle = 'rgba(0,210,200,0.07)';
  ecgCtx.lineWidth   = 0.5;
  for (let x = 0; x < w; x += 20) {
    ecgCtx.beginPath(); ecgCtx.moveTo(x, 0); ecgCtx.lineTo(x, h); ecgCtx.stroke();
  }
  for (let y = 0; y < h; y += 20) {
    ecgCtx.beginPath(); ecgCtx.moveTo(0, y); ecgCtx.lineTo(w, y); ecgCtx.stroke();
  }

  ecgCtx.beginPath();
  const mid = h / 2;
  const amp = h * 0.38;
  ecgData.forEach((v, i) => {
    const x = (i / ECG_BUFFER) * w;
    const y = mid - v * amp;
    i === 0 ? ecgCtx.moveTo(x, y) : ecgCtx.lineTo(x, y);
  });
  ecgCtx.strokeStyle  = '#00d2c8';
  ecgCtx.lineWidth    = 1.8;
  ecgCtx.shadowColor  = 'rgba(0,210,200,0.5)';
  ecgCtx.shadowBlur   = 4;
  ecgCtx.stroke();
  ecgCtx.shadowBlur   = 0;
}

function animateECG() {
  const bpm      = vitals.hr ? vitals.hr.val : 72;
  const cycleLen = (60 / bpm) * 250;
  const speed    = ECG_BUFFER / cycleLen;
  const steps    = Math.max(1, Math.round(speed * 0.8));
  for (let s = 0; s < steps; s++) {
    ecgPhase += 1 / cycleLen;
    const sample = ecgSample(ecgPhase % 1) + (Math.random() - 0.5) * 0.015;
    ecgData.shift();
    ecgData.push(sample);
  }
  drawECG();
  requestAnimationFrame(animateECG);
}

// ======================== UTILS ========================
function escHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ======================== PATIENT MANAGEMENT ========================
let editingPatientId    = null;
let dischargingPatientId = null;

function closeModal(id) {
  document.getElementById(id).style.display = 'none';
}

// -- Add Patient --
function openAddPatientModal() {
  ['ap-mrn','ap-first','ap-last','ap-ward','ap-bed'].forEach(id => {
    document.getElementById(id).value = '';
  });
  document.getElementById('ap-dob').value      = '';
  document.getElementById('ap-sex').value      = 'M';
  document.getElementById('ap-consent').checked = false;
  const errEl = document.getElementById('ap-error');
  errEl.style.display = 'none';
  const btn = document.getElementById('ap-submit');
  btn.disabled = false;
  btn.textContent = 'Register Patient';
  document.getElementById('addPatientModal').style.display = 'flex';
  setTimeout(() => document.getElementById('ap-mrn').focus(), 50);
}

async function submitAddPatient() {
  const errEl = document.getElementById('ap-error');
  const btn   = document.getElementById('ap-submit');
  errEl.style.display = 'none';

  const mrn        = document.getElementById('ap-mrn').value.trim();
  const firstName  = document.getElementById('ap-first').value.trim();
  const lastName   = document.getElementById('ap-last').value.trim();
  const dob        = document.getElementById('ap-dob').value;
  const sex        = document.getElementById('ap-sex').value;
  const ward       = document.getElementById('ap-ward').value.trim() || null;
  const bed        = document.getElementById('ap-bed').value.trim() || null;
  const consent    = document.getElementById('ap-consent').checked;

  if (!mrn || !firstName || !lastName || !dob) {
    errEl.textContent = 'MRN, first name, last name, and date of birth are required.';
    errEl.style.display = 'block';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Registering\u2026';
  try {
    const patient = await api.post('/patients', {
      mrn, first_name: firstName, last_name: lastName,
      date_of_birth: dob, sex, ward, bed_number: bed,
      consent_signed: consent,
    });
    if (!patient) { btn.disabled = false; btn.textContent = 'Register Patient'; return; }
    addLog(`Patient registered: ${firstName} ${lastName}`, 'ok');
    closeModal('addPatientModal');
    await loadPatients();
    const item = document.querySelector(`[data-patient-id="${patient.id}"]`);
    if (item) await selectPatient(patient.id, item);
  } catch (err) {
    errEl.textContent = err.message || 'Failed to register patient.';
    errEl.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Register Patient';
  }
}

// -- Edit Patient --
async function openEditPatientModal(patientId) {
  editingPatientId = patientId;
  const errEl = document.getElementById('ep-error');
  errEl.style.display = 'none';
  const btn = document.getElementById('ep-submit');
  btn.disabled = false;
  btn.textContent = 'Save Changes';

  try {
    const detail = await api.get(`/patients/${patientId}`);
    if (!detail) return;
    document.getElementById('ep-title').textContent   = `${detail.last_name}, ${detail.first_name}`;
    document.getElementById('ep-ward').value          = detail.ward || '';
    document.getElementById('ep-bed').value           = detail.bed_number || '';
    document.getElementById('ep-consent').checked     = !!detail.consent_signed;
    document.getElementById('editPatientModal').style.display = 'flex';
    setTimeout(() => document.getElementById('ep-ward').focus(), 50);
  } catch (err) {
    addLog('Could not load patient for editing: ' + err.message, 'warn');
  }
}

async function submitEditPatient() {
  const errEl = document.getElementById('ep-error');
  const btn   = document.getElementById('ep-submit');
  errEl.style.display = 'none';

  const ward    = document.getElementById('ep-ward').value.trim() || null;
  const bed     = document.getElementById('ep-bed').value.trim() || null;
  const consent = document.getElementById('ep-consent').checked;

  btn.disabled = true;
  btn.textContent = 'Saving\u2026';
  try {
    const updated = await api.patch(`/patients/${editingPatientId}`, {
      ward, bed_number: bed, consent_signed: consent,
    });
    if (!updated) { btn.disabled = false; btn.textContent = 'Save Changes'; return; }
    addLog(`Patient record updated`, 'ok');
    closeModal('editPatientModal');
    await loadPatients();
    // Refresh header if this is the currently viewed patient
    if (currentPatientId === editingPatientId) {
      document.getElementById('patientMeta').textContent =
        `\u2022 ${updated.sex} \u00B7 ${updated.ward || '\u2014'} \u00B7 Bed ${updated.bed_number || '\u2014'} \u00B7 MRN: ${updated.mrn}`;
    }
  } catch (err) {
    errEl.textContent = err.message || 'Failed to update patient.';
    errEl.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Save Changes';
  }
}

// -- Discharge Patient --
function confirmDischarge(patientId) {
  dischargingPatientId = patientId;
  const errEl = document.getElementById('discharge-error');
  errEl.style.display = 'none';
  document.getElementById('discharge-notes').value = '';
  const btn = document.getElementById('discharge-submit');
  btn.disabled = false;
  btn.textContent = 'Confirm Discharge';

  // Show patient name if we have it
  const nameEl = document.getElementById(`pname-${patientId}`);
  document.getElementById('discharge-name').textContent =
    nameEl ? nameEl.textContent : patientId.slice(0, 8) + '\u2026';

  document.getElementById('dischargeModal').style.display = 'flex';
}

async function executeDischarge() {
  const btn   = document.getElementById('discharge-submit');
  const errEl = document.getElementById('discharge-error');
  errEl.style.display = 'none';
  btn.disabled = true;
  btn.textContent = 'Discharging\u2026';

  try {
    const result = await api.patch(`/patients/${dischargingPatientId}`, {
      is_active: false,
      discharge_date: new Date().toISOString(),
    });
    if (!result) { btn.disabled = false; btn.textContent = 'Confirm Discharge'; return; }

    const patientName = document.getElementById('discharge-name').textContent;
    addLog(`Patient discharged: ${escHtml(patientName)}`, 'ok');
    closeModal('dischargeModal');

    // Clear dashboard if discharged patient was selected
    if (currentPatientId === dischargingPatientId) {
      currentPatientId = null;
      clearPatientPolling();
      latestVitalRecord  = null;
      latestAnalysisData = null;
      document.getElementById('patientName').textContent = 'No Patient Selected';
      document.getElementById('patientMeta').textContent = '\u2022 Select a patient from the queue';
      ['hr','spo2','temp','rr','glu','map','pain'].forEach(k => {
        const el = document.getElementById('val-' + k);
        if (el) el.textContent = '\u2014';
      });
      document.getElementById('val-bp').textContent = '\u2014/\u2014';
      document.getElementById('ecgMeta').textContent = 'Awaiting patient selection\u2026';
    }
    await loadPatients();
  } catch (err) {
    errEl.textContent = err.message || 'Failed to discharge patient.';
    errEl.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Confirm Discharge';
  }
}

// ======================== RECORD VITALS ========================

function openRecordVitals() {
  const modal = document.getElementById('recordVitalsModal');
  modal.style.display = 'flex';
  document.getElementById('rv-result').style.display = 'none';
  document.getElementById('rv-error').style.display  = 'none';

  if (!currentPatientId) {
    document.getElementById('rv-subtitle').textContent = 'No patient selected \u2014 select one from the queue first';
    document.getElementById('rv-submit-btn').disabled = true;
    return;
  }

  // Pre-fill with latest live values so the user can just confirm
  const presets = {
    'rv-hr':      document.getElementById('val-hr')?.textContent?.replace(/[^\d.]/g, ''),
    'rv-spo2':    document.getElementById('val-spo2')?.textContent?.replace(/[^\d.]/g, ''),
    'rv-temp':    document.getElementById('val-temp')?.textContent?.replace(/[^\d.]/g, ''),
    'rv-rr':      document.getElementById('val-rr')?.textContent?.replace(/[^\d.]/g, ''),
    'rv-gluc':    document.getElementById('val-glu')?.textContent?.replace(/[^\d.]/g, ''),
  };
  // BP: "120/80" -> split
  const bpText = document.getElementById('val-bp')?.textContent || '';
  const [sbp, dbp] = bpText.split('/');
  if (sbp && sbp !== '\u2014') presets['rv-sbp'] = sbp.trim();
  if (dbp)                     presets['rv-dbp'] = dbp.trim();

  Object.entries(presets).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el && val && val !== '\u2014' && !isNaN(parseFloat(val))) el.value = parseFloat(val).toFixed(1);
  });

  document.getElementById('rv-submit-btn').disabled = false;
  document.getElementById('rv-quality').value = '1.0';
  document.getElementById('rv-artifact').checked = false;
  document.getElementById('rv-bot').value = 'VitaBot-Unit-01';

  // Subtitle with patient name (best-effort from current badge)
  document.getElementById('rv-subtitle').textContent =
    currentPatientId ? `Patient ID: ${currentPatientId.slice(0,8)}\u2026` : 'No patient selected';
}

function closeRecordVitals() {
  document.getElementById('recordVitalsModal').style.display = 'none';
}

function parseRvNum(id) {
  const v = document.getElementById(id).value.trim();
  return v === '' ? null : parseFloat(v);
}

async function submitVitals() {
  const errEl = document.getElementById('rv-error');
  const btn   = document.getElementById('rv-submit-btn');
  errEl.style.display = 'none';
  document.getElementById('rv-result').style.display = 'none';

  if (!currentPatientId) {
    errEl.textContent = 'No patient selected.'; errEl.style.display = 'inline'; return;
  }

  const hr      = parseRvNum('rv-hr');
  const spo2    = parseRvNum('rv-spo2');
  const sbp     = parseRvNum('rv-sbp');
  const dbp     = parseRvNum('rv-dbp');
  const temp    = parseRvNum('rv-temp');
  const rr      = parseRvNum('rv-rr');
  const gluc    = parseRvNum('rv-gluc');
  const painEl  = document.getElementById('rv-pain');
  const pain    = painEl.value !== '' && document.getElementById('rv-pain-val').textContent !== '\u2014'
    ? parseInt(painEl.value) : null;

  // At least one core vital required
  if ([hr, spo2, sbp, dbp, temp, rr, gluc].every(v => v === null)) {
    errEl.textContent = 'Enter at least one vital sign value.'; errEl.style.display = 'inline'; return;
  }

  // Range checks
  const checks = [
    [hr,   0,   300, 'Heart Rate'],
    [spo2, 0,   100, 'SpO\u2082'],
    [sbp,  0,   350, 'Systolic BP'],
    [dbp,  0,   250, 'Diastolic BP'],
    [temp, 80,  115, 'Temperature'],
    [rr,   0,   80,  'Respiratory Rate'],
    [gluc, 0,   1000,'Blood Glucose'],
  ];
  for (const [val, min, max, name] of checks) {
    if (val !== null && (val < min || val > max)) {
      errEl.textContent = `${name} ${val} is out of valid range (${min}\u2013${max}).`;
      errEl.style.display = 'inline'; return;
    }
  }

  const quality  = parseFloat(document.getElementById('rv-quality').value ?? '1.0');
  const artifact = document.getElementById('rv-artifact').checked;
  const notes    = document.getElementById('rv-notes').value.trim() || null;
  const botId    = document.getElementById('rv-bot').value.trim() || 'VitaBot-Unit-01';
  const qrs      = parseRvNum('rv-qrs');
  const qtc      = parseRvNum('rv-qtc');
  const pr       = parseRvNum('rv-pr');
  const rhythm   = document.getElementById('rv-rhythm').value.trim() || null;

  const payload = {
    patient_id:       currentPatientId,
    sensor_quality:   isNaN(quality) ? 1.0 : Math.min(1, Math.max(0, quality)),
    artifact_flagged: artifact,
    recorded_by_bot:  botId,
    ...(hr    !== null ? { heart_rate:        hr    } : {}),
    ...(spo2  !== null ? { spo2:              spo2  } : {}),
    ...(sbp   !== null ? { systolic_bp:       sbp   } : {}),
    ...(dbp   !== null ? { diastolic_bp:      dbp   } : {}),
    ...(temp  !== null ? { body_temp_f:       temp  } : {}),
    ...(rr    !== null ? { respiratory_rate:  rr    } : {}),
    ...(gluc  !== null ? { blood_glucose:     gluc  } : {}),
    ...(pain  !== null ? { pain_score:        pain  } : {}),
    ...(qrs   !== null ? { qrs_duration_ms:   qrs   } : {}),
    ...(qtc   !== null ? { qtc_ms:            qtc   } : {}),
    ...(pr    !== null ? { pr_interval_ms:    pr    } : {}),
    ...(rhythm        ? { rhythm_label:       rhythm} : {}),
    ...(notes         ? { notes              } : {}),
  };

  btn.disabled = true; btn.textContent = 'Saving\u2026';

  try {
    const result = await api.post('/vitals', payload);
    if (!result) { btn.disabled = false; btn.textContent = 'Save Vitals & Run AI Analysis'; return; }

    // Show result panel
    const res = document.getElementById('rv-result');
    document.getElementById('rvr-confidence').textContent    = (result.model_confidence * 100).toFixed(1) + '%';
    document.getElementById('rvr-differentials').textContent = result.differentials_count + ' dx';
    document.getElementById('rvr-alerts').textContent        =
      result.alerts_triggered > 0 ? `\u26A0 ${result.alerts_triggered}` : '0';
    document.getElementById('rvr-alerts').style.color =
      result.alerts_triggered > 0 ? 'var(--red)' : 'var(--teal)';
    document.getElementById('rvr-time').textContent = fmtDateTime(result.recorded_at);
    res.style.display = 'block';

    addLog(`Vitals saved \u2014 AI confidence ${(result.model_confidence*100).toFixed(0)}%, ${result.alerts_triggered} alert(s)`, 'ok');

    // Refresh live display
    await loadLatestVitals(currentPatientId);
    await loadAlerts(currentPatientId);

    btn.textContent = '\u2713 Saved \u2014 Save Again';
    btn.disabled = false;

  } catch (err) {
    errEl.textContent = err.message || 'Failed to save vitals.';
    errEl.style.display = 'inline';
    btn.disabled = false;
    btn.textContent = 'Save Vitals & Run AI Analysis';
  }
}

// Backdrop + ESC
document.getElementById('recordVitalsModal').addEventListener('click', function(e) {
  if (e.target === this) closeRecordVitals();
});

// ======================== TREND ANALYSIS ========================

let trendHours = 24;
let trendData  = [];
let trendFullData = []; // from /vitals (has glucose)

const TREND_CONFIGS = {
  hr:   { key: 'heart_rate',       label: 'Heart Rate',        unit: 'bpm',   color: '#ff6b8a', refMin: 60,  refMax: 100 },
  spo2: { key: 'spo2',             label: 'SpO\u2082',         unit: '%',     color: '#00d2c8', refMin: 95,  refMax: 100 },
  temp: { key: 'body_temp_f',      label: 'Temperature',       unit: '\u00B0F',    color: '#ff8c42', refMin: 97,  refMax: 99  },
  rr:   { key: 'respiratory_rate', label: 'Respiratory Rate',  unit: '/min',  color: '#a8e6cf', refMin: 12,  refMax: 20  },
  gluc: { key: 'blood_glucose',    label: 'Blood Glucose',     unit: 'mg/dL', color: '#ffe066', refMin: 70,  refMax: 140 },
};

async function openTrendAnalysis() {
  document.getElementById('trendModal').style.display = 'flex';
  if (!currentPatientId) {
    document.getElementById('trend-subtitle').textContent = 'No patient selected';
    document.getElementById('trend-charts-grid').innerHTML =
      '<div class="trend-empty" style="grid-column:1/-1">Please select a patient from the queue first.</div>';
    return;
  }
  // Get patient name
  const p = await api.get(`/patients/${currentPatientId}`);
  if (p) document.getElementById('trend-subtitle').textContent =
    `${p.first_name} ${p.last_name} \u2014 last ${trendHours}h`;
  await loadTrendData();
}

function closeTrendAnalysis() {
  document.getElementById('trendModal').style.display = 'none';
}

async function setTrendHours(h, btn) {
  trendHours = h;
  document.querySelectorAll('.trend-time-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  // Update subtitle hours label
  const sub = document.getElementById('trend-subtitle');
  if (sub.textContent) sub.textContent = sub.textContent.replace(/last .+$/, `last ${h}h`);
  await loadTrendData();
}

async function loadTrendData() {
  if (!currentPatientId) return;
  document.getElementById('trend-refreshed').textContent = 'Loading\u2026';

  // Trend endpoint (lightweight, for charts)
  const trend = await api.get(`/vitals/patient/${currentPatientId}/trend?hours=${trendHours}`);
  // Full vitals (for glucose which trend endpoint omits)
  const full  = await api.get(`/vitals/patient/${currentPatientId}?limit=200`);

  if (!trend && !full) {
    document.getElementById('trend-refreshed').textContent = 'Failed to load';
    return;
  }

  trendData     = trend  || [];
  trendFullData = (full  || []).filter(v => {
    const t = new Date(v.recorded_at).getTime();
    const cutoff = Date.now() - trendHours * 3600 * 1000;
    return t >= cutoff;
  }).reverse(); // oldest first for charting

  document.getElementById('trend-refreshed').textContent =
    `Refreshed ${new Date().toLocaleTimeString('en-US', {hour:'2-digit', minute:'2-digit'})} \u00B7 ${trendData.length} points`;

  drawAllTrendCharts();
  renderTrendStats();
}

function calcStats(values) {
  const v = values.filter(x => x != null);
  if (!v.length) return null;
  const min = Math.min(...v), max = Math.max(...v);
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  const last = v[v.length - 1];
  const first = v[0];
  const change = last - first;
  return { min, max, avg, last, first, change, count: v.length };
}

function drawLineChart(canvasId, pts, { color, refMin, refMax, unit }) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;

  const dpr = window.devicePixelRatio || 1;
  canvas.width  = canvas.offsetWidth  * dpr;
  canvas.height = canvas.offsetHeight * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = canvas.offsetWidth, H = canvas.offsetHeight;
  const pL = 38, pR = 10, pT = 10, pB = 26;
  const cW = W - pL - pR, cH = H - pT - pB;

  ctx.fillStyle = getCssVar('--surface');
  ctx.fillRect(0, 0, W, H);

  if (!pts.length) {
    ctx.fillStyle = getCssVar('--text-muted');
    ctx.font = '10px DM Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('No data in range', W / 2, H / 2 + 4);
    return null;
  }

  const vals = pts.map(p => p.v);
  let vMin = Math.min(...vals, refMin ?? Infinity);
  let vMax = Math.max(...vals, refMax ?? -Infinity);
  if (vMin === Infinity || vMax === -Infinity) { vMin = 0; vMax = 100; }
  if (vMin === vMax) { vMin -= 5; vMax += 5; }
  const pad = (vMax - vMin) * 0.18;
  vMin -= pad; vMax += pad;

  const tMin = pts[0].t, tMax = pts[pts.length - 1].t === pts[0].t ? pts[0].t + 1 : pts[pts.length - 1].t;
  const xOf = t => pL + ((t - tMin) / (tMax - tMin)) * cW;
  const yOf = v => pT + cH - ((v - vMin) / (vMax - vMin)) * cH;

  // Normal range band
  if (refMin != null && refMax != null) {
    ctx.fillStyle = color + '12';
    const bT = Math.max(pT, yOf(refMax)), bB = Math.min(pT + cH, yOf(refMin));
    ctx.fillRect(pL, bT, cW, bB - bT);
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = color + '35';
    ctx.lineWidth = 1;
    [refMin, refMax].forEach(rv => {
      if (rv >= vMin && rv <= vMax) {
        ctx.beginPath(); ctx.moveTo(pL, yOf(rv)); ctx.lineTo(pL + cW, yOf(rv)); ctx.stroke();
      }
    });
    ctx.setLineDash([]);
  }

  // Grid
  ctx.strokeStyle = getCssVar('--grid-line');
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const v = vMin + (i / 4) * (vMax - vMin);
    const y = yOf(v);
    ctx.beginPath(); ctx.moveTo(pL, y); ctx.lineTo(pL + cW, y); ctx.stroke();
    ctx.fillStyle = getCssVar('--text-muted');
    ctx.font = '8px DM Mono, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(v.toFixed(v < 10 ? 1 : 0), pL - 3, y + 3);
  }

  // Gradient fill
  const grad = ctx.createLinearGradient(0, pT, 0, pT + cH);
  grad.addColorStop(0, color + '55');
  grad.addColorStop(1, color + '00');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(xOf(pts[0].t), yOf(pts[0].v));
  pts.forEach(p => ctx.lineTo(xOf(p.t), yOf(p.v)));
  ctx.lineTo(xOf(pts[pts.length - 1].t), pT + cH);
  ctx.lineTo(xOf(pts[0].t), pT + cH);
  ctx.closePath(); ctx.fill();

  // Line
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(xOf(pts[0].t), yOf(pts[0].v));
  pts.forEach(p => ctx.lineTo(xOf(p.t), yOf(p.v)));
  ctx.stroke();

  // Dots (only when few points)
  if (pts.length <= 60) {
    pts.forEach(p => {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(xOf(p.t), yOf(p.v), 2.5, 0, Math.PI * 2); ctx.fill();
    });
  }

  // X-axis time labels
  const numX = Math.min(pts.length, 5);
  ctx.fillStyle = getCssVar('--text-muted');
  ctx.font = '8px DM Mono, monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < numX; i++) {
    const idx = Math.round(i / (numX - 1) * (pts.length - 1));
    const x = xOf(pts[idx].t);
    const d = new Date(pts[idx].t);
    ctx.fillText(d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }), x, pT + cH + 18);
  }

  return calcStats(vals);
}

function drawBPChart(data) {
  const canvas = document.getElementById('tc-bp');
  if (!canvas) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width  = canvas.offsetWidth  * dpr;
  canvas.height = canvas.offsetHeight * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = canvas.offsetWidth, H = canvas.offsetHeight;
  const pL = 38, pR = 10, pT = 10, pB = 26;
  const cW = W - pL - pR, cH = H - pT - pB;

  ctx.fillStyle = getCssVar('--surface');
  ctx.fillRect(0, 0, W, H);

  const sysPts = data.filter(d => d.systolic_bp  != null).map(d => ({ t: new Date(d.recorded_at).getTime(), v: d.systolic_bp }));
  const diaPts = data.filter(d => d.diastolic_bp != null).map(d => ({ t: new Date(d.recorded_at).getTime(), v: d.diastolic_bp }));

  if (!sysPts.length && !diaPts.length) {
    ctx.fillStyle = getCssVar('--text-muted'); ctx.font = '10px DM Mono,monospace';
    ctx.textAlign = 'center'; ctx.fillText('No data in range', W / 2, H / 2 + 4); return;
  }

  const allVals = [...sysPts, ...diaPts].map(p => p.v);
  const allTs   = [...sysPts, ...diaPts].map(p => p.t);
  let vMin = Math.min(...allVals, 50), vMax = Math.max(...allVals, 150);
  const vPad = (vMax - vMin) * 0.18; vMin -= vPad; vMax += vPad;
  const tMin = Math.min(...allTs), tMax = Math.max(...allTs) === tMin ? tMin + 1 : Math.max(...allTs);
  const xOf = t => pL + ((t - tMin) / (tMax - tMin)) * cW;
  const yOf = v => pT + cH - ((v - vMin) / (vMax - vMin)) * cH;

  // Grid
  ctx.strokeStyle = getCssVar('--grid-line'); ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const v = vMin + (i / 4) * (vMax - vMin); const y = yOf(v);
    ctx.beginPath(); ctx.moveTo(pL, y); ctx.lineTo(pL + cW, y); ctx.stroke();
    ctx.fillStyle = getCssVar('--text-muted'); ctx.font = '8px DM Mono,monospace'; ctx.textAlign = 'right';
    ctx.fillText(v.toFixed(0), pL - 3, y + 3);
  }

  // Draw each line
  const drawSet = (pts, color) => {
    if (!pts.length) return;
    const grad = ctx.createLinearGradient(0, pT, 0, pT + cH);
    grad.addColorStop(0, color + '30'); grad.addColorStop(1, color + '00');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(xOf(pts[0].t), yOf(pts[0].v));
    pts.forEach(p => ctx.lineTo(xOf(p.t), yOf(p.v)));
    ctx.lineTo(xOf(pts[pts.length-1].t), pT + cH); ctx.lineTo(xOf(pts[0].t), pT + cH);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(xOf(pts[0].t), yOf(pts[0].v));
    pts.forEach(p => ctx.lineTo(xOf(p.t), yOf(p.v))); ctx.stroke();
    if (pts.length <= 60) pts.forEach(p => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(xOf(p.t), yOf(p.v), 2.5, 0, Math.PI*2); ctx.fill(); });
  };
  drawSet(sysPts, '#ffa500');
  drawSet(diaPts, '#6495ed');

  // X labels
  const allPts = [...sysPts, ...diaPts].sort((a,b) => a.t - b.t);
  const numX = Math.min(allPts.length, 5);
  ctx.fillStyle = getCssVar('--text-muted'); ctx.font = '8px DM Mono,monospace'; ctx.textAlign = 'center';
  for (let i = 0; i < numX; i++) {
    const idx = Math.round(i / (numX - 1) * (allPts.length - 1));
    const d = new Date(allPts[idx].t);
    ctx.fillText(d.toLocaleTimeString('en-US', {hour:'2-digit', minute:'2-digit', hour12:false}), xOf(allPts[idx].t), pT + cH + 18);
  }
}

function miniStats(stats, unit) {
  if (!stats) return '<span style="color:var(--text-muted)">No data</span>';
  const chg = stats.change >= 0 ? `+${stats.change.toFixed(1)}` : stats.change.toFixed(1);
  const chgColor = Math.abs(stats.change) < 2 ? 'var(--text-muted)' : stats.change > 0 ? '#ffa500' : '#6495ed';
  return `Min: <span>${stats.min.toFixed(1)}</span> &nbsp;Max: <span>${stats.max.toFixed(1)}</span> &nbsp;Avg: <span>${stats.avg.toFixed(1)}</span> &nbsp;\u0394: <span style="color:${chgColor}">${chg} ${unit}</span>`;
}

function drawAllTrendCharts() {
  const src = trendData; // from trend endpoint
  const toPts = (data, key) => data.filter(d => d[key] != null)
    .map(d => ({ t: new Date(d.recorded_at).getTime(), v: d[key] }));

  // HR
  const hrStats = drawLineChart('tc-hr', toPts(src, 'heart_rate'), TREND_CONFIGS.hr);
  document.getElementById('tlast-hr').textContent = hrStats ? hrStats.last.toFixed(0) + ' bpm' : '\u2014';
  document.getElementById('tms-hr').innerHTML = miniStats(hrStats, 'bpm');

  // SpO2
  const spo2Stats = drawLineChart('tc-spo2', toPts(src, 'spo2'), TREND_CONFIGS.spo2);
  document.getElementById('tlast-spo2').textContent = spo2Stats ? spo2Stats.last.toFixed(1) + ' %' : '\u2014';
  document.getElementById('tms-spo2').innerHTML = miniStats(spo2Stats, '%');

  // BP (dual line, uses trendData which has systolic/diastolic)
  drawBPChart(src);
  const sysLast = src.filter(d => d.systolic_bp != null).at(-1);
  const diaLast = src.filter(d => d.diastolic_bp != null).at(-1);
  document.getElementById('tlast-bp').textContent =
    sysLast ? `${sysLast.systolic_bp.toFixed(0)}/${(diaLast?.diastolic_bp ?? 0).toFixed(0)}` : '\u2014';
  const sysStats = calcStats(src.filter(d => d.systolic_bp != null).map(d => d.systolic_bp));
  document.getElementById('tms-bp').innerHTML =
    sysStats ? `Sys \u2014 ${miniStats(sysStats, 'mmHg')}` : '<span style="color:var(--text-muted)">No data</span>';

  // Temp
  const tempStats = drawLineChart('tc-temp', toPts(src, 'body_temp_f'), TREND_CONFIGS.temp);
  document.getElementById('tlast-temp').textContent = tempStats ? tempStats.last.toFixed(1) + ' \u00B0F' : '\u2014';
  document.getElementById('tms-temp').innerHTML = miniStats(tempStats, '\u00B0F');

  // RR
  const rrStats = drawLineChart('tc-rr', toPts(src, 'respiratory_rate'), TREND_CONFIGS.rr);
  document.getElementById('tlast-rr').textContent = rrStats ? rrStats.last.toFixed(0) + '/min' : '\u2014';
  document.getElementById('tms-rr').innerHTML = miniStats(rrStats, '/min');

  // Glucose (from full vitals -- trend endpoint doesn't include it)
  const glucStats = drawLineChart('tc-gluc', toPts(trendFullData, 'blood_glucose'), TREND_CONFIGS.gluc);
  document.getElementById('tlast-gluc').textContent = glucStats ? glucStats.last.toFixed(0) + ' mg/dL' : '\u2014';
  document.getElementById('tms-gluc').innerHTML = miniStats(glucStats, 'mg/dL');
}

function renderTrendStats() {
  const src = trendData;
  const rows = [
    { label: 'Heart Rate',         unit: 'bpm',   vals: src.map(d => d.heart_rate),       color: '#ff6b8a' },
    { label: 'SpO\u2082',          unit: '%',     vals: src.map(d => d.spo2),              color: '#00d2c8' },
    { label: 'Systolic BP',        unit: 'mmHg',  vals: src.map(d => d.systolic_bp),       color: '#ffa500' },
    { label: 'Diastolic BP',       unit: 'mmHg',  vals: src.map(d => d.diastolic_bp),      color: '#6495ed' },
    { label: 'Temperature',        unit: '\u00B0F',    vals: src.map(d => d.body_temp_f),       color: '#ff8c42' },
    { label: 'Respiratory Rate',   unit: '/min',  vals: src.map(d => d.respiratory_rate),  color: '#a8e6cf' },
    { label: 'Blood Glucose',      unit: 'mg/dL', vals: trendFullData.map(d => d.blood_glucose), color: '#ffe066' },
  ];

  const trs = rows.map(r => {
    const s = calcStats(r.vals);
    if (!s) return `<tr><td style="color:${r.color};font-weight:700">${r.label}</td><td colspan="5" style="color:var(--text-muted)">No data</td></tr>`;
    const chg = s.change >= 0 ? `\u25B2 ${s.change.toFixed(1)}` : `\u25BC ${Math.abs(s.change).toFixed(1)}`;
    const chgCol = Math.abs(s.change) < 2 ? 'var(--text-muted)' : s.change > 0 ? '#ffa500' : '#6495ed';
    return `<tr>
      <td style="color:${r.color};font-weight:700">${r.label}</td>
      <td class="trend-val-cell">${s.last.toFixed(1)} <span style="color:var(--text-muted);font-weight:400;font-size:10px">${r.unit}</span></td>
      <td class="trend-val-cell">${s.min.toFixed(1)}</td>
      <td class="trend-val-cell">${s.max.toFixed(1)}</td>
      <td class="trend-val-cell">${s.avg.toFixed(1)}</td>
      <td class="trend-val-cell" style="color:${chgCol}">${chg} ${r.unit}</td>
      <td style="color:var(--text-muted);font-size:11px">${s.count} pts</td>
    </tr>`;
  }).join('');

  document.getElementById('trend-stats-body').innerHTML = `
    <table class="trend-stats-table">
      <thead>
        <tr><th>Vital</th><th>Last</th><th>Min</th><th>Max</th><th>Avg</th><th>Change (first\u2192last)</th><th>Points</th></tr>
      </thead>
      <tbody>${trs}</tbody>
    </table>`;
}

// Backdrop + ESC
document.getElementById('trendModal').addEventListener('click', function(e) {
  if (e.target === this) closeTrendAnalysis();
});

// ======================== MEDICATION LOG ========================

let medCurrentPatientId = null;

async function openMedLog() {
  document.getElementById('medLogModal').style.display = 'flex';
  togglePrescribeForm(false);

  if (!currentPatientId) {
    document.getElementById('med-body').innerHTML =
      '<div class="med-empty">Please select a patient from the queue first.</div>';
    document.getElementById('med-patient-subtitle').textContent = 'No patient selected';
    return;
  }

  medCurrentPatientId = currentPatientId;

  // Get patient name for subtitle
  const p = await api.get(`/patients/${currentPatientId}`);
  if (p) {
    document.getElementById('med-patient-subtitle').textContent =
      `${p.first_name} ${p.last_name} \u2014 MRN: ${p.mrn}`;
  }

  await loadMedications();
}

function closeMedLog() {
  document.getElementById('medLogModal').style.display = 'none';
  togglePrescribeForm(false);
}

function togglePrescribeForm(open) {
  const form = document.getElementById('med-prescribe-form');
  form.classList.toggle('open', open);
  if (!open) {
    ['mf-name','mf-dosage','mf-frequency','mf-notes'].forEach(id => {
      document.getElementById(id).value = '';
    });
    document.getElementById('mf-route').value = 'oral';
    document.getElementById('mf-start').value = '';
    document.getElementById('mf-end').value = '';
    document.getElementById('mf-error').style.display = 'none';
  }
}

async function loadMedications() {
  if (!medCurrentPatientId) return;
  const status = document.getElementById('med-status-filter').value;
  let path = `/medications/patient/${medCurrentPatientId}?page_size=100`;
  if (status) path += `&status=${encodeURIComponent(status)}`;

  document.getElementById('med-body').innerHTML = '<div class="med-empty">Loading\u2026</div>';
  const data = await api.get(path);

  if (!data) { document.getElementById('med-body').innerHTML = '<div class="med-empty">Failed to load medications.</div>'; return; }

  document.getElementById('med-count').textContent = `${data.length} record${data.length !== 1 ? 's' : ''}`;
  renderMedTable(data);
}

function medStatusBadge(status) {
  const cls = { active: 'ms-active', completed: 'ms-completed',
    discontinued: 'ms-discontinued', on_hold: 'ms-on_hold' }[status] || 'ms-active';
  return `<span class="med-status ${cls}">${escHtml(status.replace('_', ' '))}</span>`;
}

function renderMedTable(meds) {
  const body = document.getElementById('med-body');
  if (!meds.length) {
    body.innerHTML = '<div class="med-empty">No medications found for this filter.</div>'; return;
  }

  const rows = meds.map(m => {
    const actions = m.status === 'active' ? `
      <button class="med-action-btn" onclick="quickUpdateMed('${escHtml(m.id)}','on_hold')">Hold</button>
      <button class="med-action-btn danger" onclick="quickUpdateMed('${escHtml(m.id)}','discontinued')">D/C</button>
      <button class="med-action-btn" onclick="quickUpdateMed('${escHtml(m.id)}','completed')">Complete</button>
    ` : m.status === 'on_hold' ? `
      <button class="med-action-btn" onclick="quickUpdateMed('${escHtml(m.id)}','active')">Resume</button>
      <button class="med-action-btn danger" onclick="quickUpdateMed('${escHtml(m.id)}','discontinued')">D/C</button>
    ` : '\u2014';

    return `<tr>
      <td style="font-weight:600;color:var(--text)">${escHtml(m.medication_name)}</td>
      <td>${escHtml(m.dosage)}</td>
      <td><span class="med-route-badge">${escHtml(m.route)}</span></td>
      <td>${escHtml(m.frequency)}</td>
      <td>${medStatusBadge(m.status)}</td>
      <td style="font-size:11px;font-family:var(--font-mono)">${fmtDate(m.prescribed_at)}</td>
      <td style="font-size:11px;font-family:var(--font-mono)">${fmtDate(m.start_date)}</td>
      <td style="font-size:11px;font-family:var(--font-mono)">${fmtDate(m.end_date)}</td>
      <td style="color:var(--text-muted);max-width:180px">${escHtml(m.notes || '\u2014')}</td>
      <td>${actions}</td>
    </tr>`;
  }).join('');

  body.innerHTML = `
    <table class="med-table">
      <thead>
        <tr>
          <th>Medication</th><th>Dosage</th><th>Route</th><th>Frequency</th>
          <th>Status</th><th>Prescribed</th><th>Start</th><th>End</th>
          <th>Notes</th><th>Actions</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

async function submitPrescription() {
  const errEl = document.getElementById('mf-error');
  const btn   = document.getElementById('mf-submit');
  errEl.style.display = 'none';

  const name      = document.getElementById('mf-name').value.trim();
  const dosage    = document.getElementById('mf-dosage').value.trim();
  const route     = document.getElementById('mf-route').value;
  const frequency = document.getElementById('mf-frequency').value.trim();
  const startVal  = document.getElementById('mf-start').value;
  const endVal    = document.getElementById('mf-end').value;
  const notes     = document.getElementById('mf-notes').value.trim() || null;

  if (!name || !dosage || !frequency) {
    errEl.textContent = 'Medication name, dosage, and frequency are required.';
    errEl.style.display = 'block'; return;
  }

  btn.disabled = true; btn.textContent = 'Prescribing\u2026';

  try {
    const payload = {
      patient_id: medCurrentPatientId,
      medication_name: name, dosage, route, frequency,
      ...(startVal ? { start_date: new Date(startVal).toISOString() } : {}),
      ...(endVal   ? { end_date:   new Date(endVal).toISOString()   } : {}),
      ...(notes    ? { notes }                                         : {}),
    };
    const result = await api.post('/medications', payload);
    if (result) {
      addLog(`Medication prescribed: ${name} ${dosage}`, 'ok');
      togglePrescribeForm(false);
      await loadMedications();
    }
  } catch (err) {
    errEl.textContent = err.message || 'Failed to prescribe medication.';
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Prescribe';
  }
}

async function quickUpdateMed(medId, newStatus) {
  const result = await api.patch(`/medications/${medId}`, { status: newStatus });
  if (result) {
    addLog(`Medication status \u2192 ${newStatus}`, 'ok');
    await loadMedications();
  }
}

// Close on backdrop click and ESC
document.getElementById('medLogModal').addEventListener('click', function(e) {
  if (e.target === this) closeMedLog();
});

// ======================== AUDIT TRAIL ========================

let auditData = [];
let auditRefreshTimer = null;

function auditActionClass(action) {
  if (!action) return 'aa-default';
  const a = action.toUpperCase();
  if (a === 'LOGIN')              return 'aa-login';
  if (a === 'REGISTER')          return 'aa-register';
  if (a === 'CREATE')            return 'aa-create';
  if (a === 'READ')              return 'aa-read';
  if (a === 'UPDATE')            return 'aa-update';
  if (a === 'DELETE')            return 'aa-delete';
  if (a.startsWith('AI'))       return 'aa-ai';
  if (a.startsWith('ALERT'))    return 'aa-alert';
  if (a.includes('REVIEW'))     return 'aa-review';
  return 'aa-default';
}

async function openAuditTrail() {
  document.getElementById('auditTrailModal').style.display = 'flex';
  await loadAuditLogs();
  // Auto-refresh every 30s
  auditRefreshTimer = setInterval(loadAuditLogs, 30000);
}

function closeAuditTrail() {
  document.getElementById('auditTrailModal').style.display = 'none';
  clearInterval(auditRefreshTimer);
  auditRefreshTimer = null;
}

async function loadAuditLogs() {
  const action    = document.getElementById('audit-action-filter').value;
  const patientId = document.getElementById('audit-patient-filter').value.trim();
  const userId    = document.getElementById('audit-user-filter').value.trim();
  const limit     = document.getElementById('audit-limit-filter').value;

  let path = `/audit?limit=${limit}`;
  if (action)    path += `&action=${encodeURIComponent(action)}`;
  if (patientId) path += `&patient_id=${encodeURIComponent(patientId)}`;
  if (userId)    path += `&user_id=${encodeURIComponent(userId)}`;

  document.getElementById('audit-body').innerHTML = '<div class="audit-empty">Loading\u2026</div>';

  const data = await api.get(path);

  if (data === null) {
    // 403 or auth error -- already handled by api client
    document.getElementById('audit-body').innerHTML =
      '<div class="audit-admin-only">\u26A0 Admin access required to view the audit trail.<br>' +
      '<span style="font-size:12px;color:var(--text-muted)">Log in as an admin account to access this feature.</span></div>';
    document.getElementById('audit-count').textContent = '\u2014';
    return;
  }

  auditData = data;
  document.getElementById('audit-count').textContent = data.length;
  document.getElementById('audit-refreshed').textContent = new Date().toLocaleTimeString();
  renderAuditTable(data);
}

function renderAuditTable(rows) {
  const body = document.getElementById('audit-body');
  if (!rows.length) {
    body.innerHTML = '<div class="audit-empty">No audit records match the current filters.</div>';
    return;
  }

  const trs = rows.map(r => {
    const ts    = fmtDateTime(r.timestamp);
    const cls   = auditActionClass(r.action);
    const ok    = r.success
      ? '<span class="audit-success">\u2713</span>'
      : '<span class="audit-failure">\u2717</span>';
    const desc  = escHtml(r.description || '\u2014');
    const resType = escHtml(r.resource_type || '\u2014');
    const resId   = r.resource_id
      ? `<span title="${escHtml(r.resource_id)}" style="font-family:var(--font-mono);font-size:10px">${escHtml(r.resource_id.slice(0,8))}\u2026</span>`
      : '\u2014';
    const pid = r.patient_id
      ? `<span title="${escHtml(r.patient_id)}" style="font-family:var(--font-mono);font-size:10px">${escHtml(r.patient_id.slice(0,8))}\u2026</span>`
      : '\u2014';
    const uid = r.user_id
      ? `<span title="${escHtml(r.user_id)}" style="font-family:var(--font-mono);font-size:10px">${escHtml(r.user_id.slice(0,8))}\u2026</span>`
      : '\u2014';
    return `<tr>
      <td style="white-space:nowrap;font-family:var(--font-mono);font-size:11px">${escHtml(ts)}</td>
      <td><span class="audit-action ${cls}">${escHtml(r.action || '\u2014')}</span></td>
      <td>${uid}</td>
      <td style="font-size:11px">${escHtml(r.user_role || '\u2014')}</td>
      <td style="font-size:11px">${resType}</td>
      <td>${resId}</td>
      <td>${pid}</td>
      <td style="max-width:300px">${desc}</td>
      <td style="text-align:center">${ok}</td>
    </tr>`;
  }).join('');

  body.innerHTML = `
    <table class="audit-table">
      <thead>
        <tr>
          <th>Timestamp</th><th>Action</th><th>User ID</th><th>Role</th>
          <th>Resource</th><th>Resource ID</th><th>Patient ID</th>
          <th>Description</th><th>OK</th>
        </tr>
      </thead>
      <tbody>${trs}</tbody>
    </table>`;
}

function exportAuditCsv() {
  if (!auditData.length) return;
  const headers = ['timestamp','action','user_id','user_role','resource_type','resource_id','patient_id','description','success'];
  const rows = auditData.map(r =>
    headers.map(h => {
      const v = r[h] == null ? '' : String(r[h]);
      return v.includes(',') || v.includes('"') || v.includes('\n')
        ? `"${v.replace(/"/g, '""')}"` : v;
    }).join(',')
  );
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = `vitabot-audit-${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  addLog('Audit log exported as CSV', 'ok');
}

// Close on backdrop click and ESC
document.getElementById('auditTrailModal').addEventListener('click', function(e) {
  if (e.target === this) closeAuditTrail();
});

// ======================== AUTH: REGISTER ========================

function switchAuthTab(tab) {
  ['signin','register'].forEach(t => {
    document.getElementById(`tab-${t}`).classList.toggle('active', t === tab);
    document.getElementById(`panel-${t}`).classList.toggle('active', t === tab);
  });
  // Clear errors/success when switching
  ['loginError','registerError','registerSuccess'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
}

function updatePwStrength(pw) {
  const fill = document.getElementById('pw-fill');
  const hint = document.getElementById('pw-hint');
  let score = 0;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[!@#$%^&*(),.?":{}|<>]/.test(pw)) score++;

  const pct   = (score / 4) * 100;
  const color = score <= 1 ? '#ff4f6a' : score === 2 ? '#ffa500' : score === 3 ? '#ffe066' : '#00d2c8';
  fill.style.width = pct + '%';
  fill.style.background = color;

  hint.textContent = score === 4 ? 'Very strong' : score === 3 ? 'Strong \u2014 add a special char' :
    score === 2 ? 'Fair \u2014 needs more variety' : 'Must be 12+ chars with uppercase, digit, and special character';
  hint.style.color = color;
}

async function doRegister() {
  const errEl     = document.getElementById('registerError');
  const successEl = document.getElementById('registerSuccess');
  const btn       = document.getElementById('registerBtn');

  errEl.style.display = 'none';
  successEl.style.display = 'none';

  const fullName = document.getElementById('reg-fullname').value.trim();
  const username = document.getElementById('reg-username').value.trim();
  const email    = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-password').value;
  const role     = document.getElementById('reg-role').value;
  const dept     = document.getElementById('reg-dept').value.trim() || null;
  const license  = document.getElementById('reg-license').value.trim() || null;

  // Client-side validation mirrors server schema
  if (!fullName || fullName.length < 2) {
    errEl.textContent = 'Full name must be at least 2 characters.';
    errEl.style.display = 'block'; return;
  }
  if (!username || username.length < 3) {
    errEl.textContent = 'Username must be at least 3 characters.';
    errEl.style.display = 'block'; return;
  }
  if (!email || !/^[\w.+-]+@[\w-]+\.[a-zA-Z]{2,}$/.test(email)) {
    errEl.textContent = 'Please enter a valid email address.';
    errEl.style.display = 'block'; return;
  }
  if (password.length < 12) {
    errEl.textContent = 'Password must be at least 12 characters.';
    errEl.style.display = 'block'; return;
  }
  if (!/[A-Z]/.test(password)) {
    errEl.textContent = 'Password must contain at least one uppercase letter.';
    errEl.style.display = 'block'; return;
  }
  if (!/[0-9]/.test(password)) {
    errEl.textContent = 'Password must contain at least one digit.';
    errEl.style.display = 'block'; return;
  }
  if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
    errEl.textContent = 'Password must contain at least one special character (!@#$%^&*\u2026).';
    errEl.style.display = 'block'; return;
  }

  btn.disabled = true;
  btn.textContent = 'Creating account\u2026';

  try {
    const data = await api.post('/auth/register', {
      username, email, full_name: fullName, password, role,
      ...(dept    ? { department:     dept    } : {}),
      ...(license ? { license_number: license } : {}),
    });

    successEl.textContent = `Account created for ${escHtml(data.username)}! You can now sign in.`;
    successEl.style.display = 'block';

    // Clear form and switch to sign-in after short delay
    ['reg-fullname','reg-username','reg-email','reg-password','reg-dept','reg-license']
      .forEach(id => { document.getElementById(id).value = ''; });
    document.getElementById('reg-role').value = 'viewer';
    document.getElementById('pw-fill').style.width = '0';
    document.getElementById('pw-hint').textContent = 'Must be 12+ chars with uppercase, digit, and special character';
    document.getElementById('pw-hint').style.color = '';

    addLog(`New user registered: ${data.username} (${data.role})`, 'ok');
    setTimeout(() => switchAuthTab('signin'), 2000);

  } catch (err) {
    errEl.textContent = err.message || 'Registration failed. Please try again.';
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Create Account';
  }
}

// ======================== PATIENT RECORDS ========================

let recCurrentTab = 'demo';
let recPatientCache = null; // cached detail from API

function fmtDateTime(iso) {
  if (!iso) return '\u2014';
  const d = new Date(iso);
  return d.toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true });
}

function fmtDate(iso) {
  if (!iso) return '\u2014';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
}

function calcAge(dobIso) {
  if (!dobIso) return '\u2014';
  const dob = new Date(dobIso);
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  if (today.getMonth() < dob.getMonth() ||
      (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate())) age--;
  return age + ' yrs';
}

function badgeHtml(value, cls) {
  if (!value) return '<span style="color:var(--text-muted)">\u2014</span>';
  return `<span class="rec-badge ${escHtml(cls || value.toLowerCase())}">${escHtml(value)}</span>`;
}

async function openPatientRecords() {
  const modal = document.getElementById('patientRecordsModal');
  modal.style.display = 'flex';
  recCurrentTab = 'demo';
  // Reset tabs
  document.querySelectorAll('.rec-tab').forEach(t => t.classList.remove('active'));
  document.getElementById('rec-tab-demo').classList.add('active');

  if (!currentPatientId) {
    document.getElementById('rec-body').innerHTML =
      '<div class="rec-no-data">Please select a patient from the queue first.</div>';
    document.getElementById('rec-patient-subtitle').textContent = 'No patient selected';
    return;
  }

  document.getElementById('rec-body').innerHTML = '<div class="rec-loading">Loading\u2026</div>';
  // Fetch patient detail (has PHI)
  recPatientCache = await api.get(`/patients/${currentPatientId}`);
  if (!recPatientCache) return;

  document.getElementById('rec-patient-subtitle').textContent =
    `${recPatientCache.first_name} ${recPatientCache.last_name} \u2014 MRN: ${recPatientCache.mrn}`;

  await loadRecordsTab('demo');
}

function closePatientRecords() {
  document.getElementById('patientRecordsModal').style.display = 'none';
}

async function switchRecordsTab(tab, btnEl) {
  recCurrentTab = tab;
  document.querySelectorAll('.rec-tab').forEach(t => t.classList.remove('active'));
  btnEl.classList.add('active');
  document.getElementById('rec-body').innerHTML = '<div class="rec-loading">Loading\u2026</div>';
  await loadRecordsTab(tab);
}

async function loadRecordsTab(tab) {
  if (tab === 'demo')   { renderDemographics(); return; }
  if (tab === 'vitals') { await renderVitalsHistory(); return; }
  if (tab === 'ai')     { await renderAnalysesHistory(); return; }
  if (tab === 'alerts') { await renderAlertsHistory(); return; }
}

function renderDemographics() {
  const p = recPatientCache;
  if (!p) { document.getElementById('rec-body').innerHTML = '<div class="rec-no-data">No data.</div>'; return; }
  const sexLabel = p.sex === 'M' ? 'Male' : p.sex === 'F' ? 'Female' : 'Other';
  const html = `
    <div class="demo-grid">
      <div class="demo-card">
        <div class="demo-card-label">First Name</div>
        <div class="demo-card-value">${escHtml(p.first_name)}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Last Name</div>
        <div class="demo-card-value">${escHtml(p.last_name)}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">MRN</div>
        <div class="demo-card-value teal">${escHtml(p.mrn)}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Date of Birth</div>
        <div class="demo-card-value">${escHtml(p.date_of_birth || '\u2014')}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Age</div>
        <div class="demo-card-value">${calcAge(p.date_of_birth)}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Sex</div>
        <div class="demo-card-value">${escHtml(sexLabel)}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Ward</div>
        <div class="demo-card-value">${escHtml(p.ward || '\u2014')}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Bed</div>
        <div class="demo-card-value">${escHtml(p.bed_number || '\u2014')}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Status</div>
        <div class="demo-card-value">${p.is_active ? '<span style="color:var(--teal)">Active</span>' : '<span style="color:var(--red)">Discharged</span>'}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Consent Signed</div>
        <div class="demo-card-value">${p.consent_signed ? '<span style="color:var(--teal)">Yes</span>' : '<span style="color:var(--yellow)">No</span>'}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Admission Date</div>
        <div class="demo-card-value" style="font-size:12px">${fmtDate(p.admission_date)}</div>
      </div>
      <div class="demo-card">
        <div class="demo-card-label">Patient ID</div>
        <div class="demo-card-value" style="font-size:11px;color:var(--text-muted)">${escHtml(p.id)}</div>
      </div>
    </div>`;
  document.getElementById('rec-body').innerHTML = html;
}

async function renderVitalsHistory() {
  const data = await api.get(`/vitals/patient/${currentPatientId}?page=1&page_size=50`);
  const body = document.getElementById('rec-body');
  if (!data || !data.length) {
    body.innerHTML = '<div class="rec-no-data">No vital records found.</div>'; return;
  }
  const rows = data.map(v => `
    <tr>
      <td>${fmtDateTime(v.recorded_at)}</td>
      <td>${v.heart_rate != null ? v.heart_rate.toFixed(0) + ' bpm' : '\u2014'} ${badgeHtml(v.hr_status, v.hr_status)}</td>
      <td>${v.spo2 != null ? v.spo2.toFixed(1) + ' %' : '\u2014'} ${badgeHtml(v.spo2_status, v.spo2_status)}</td>
      <td>${v.systolic_bp != null ? v.systolic_bp.toFixed(0) + '/' + (v.diastolic_bp||0).toFixed(0) : '\u2014'} ${badgeHtml(v.bp_status, v.bp_status)}</td>
      <td>${v.body_temp_f != null ? v.body_temp_f.toFixed(1) + ' \u00B0F' : '\u2014'} ${badgeHtml(v.temp_status, v.temp_status)}</td>
      <td>${v.respiratory_rate != null ? v.respiratory_rate.toFixed(0) + '/min' : '\u2014'} ${badgeHtml(v.rr_status, v.rr_status)}</td>
      <td>${v.blood_glucose != null ? v.blood_glucose.toFixed(0) + ' mg/dL' : '\u2014'}</td>
      <td>${v.pain_score != null ? v.pain_score + '/10' : '\u2014'}</td>
      <td>${escHtml(v.recorded_by_bot || '\u2014')}</td>
    </tr>`).join('');
  body.innerHTML = `
    <div class="rec-table-wrap">
      <table class="rec-table">
        <thead>
          <tr>
            <th>Recorded At</th><th>Heart Rate</th><th>SpO\u2082</th>
            <th>BP (mmHg)</th><th>Temp</th><th>Resp Rate</th>
            <th>Glucose</th><th>Pain</th><th>Bot</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function renderAnalysesHistory() {
  const data = await api.get(`/analyses/patient/${currentPatientId}?page=1&page_size=20`);
  const body = document.getElementById('rec-body');
  if (!data || !data.length) {
    body.innerHTML = '<div class="rec-no-data">No AI analyses found.</div>'; return;
  }
  const cards = data.map(a => {
    const diffs = (a.differentials || []).map(d => `
      <div class="rec-diff-item">
        <div class="rec-diff-name">${escHtml(d.name)}</div>
        <div class="rec-diff-meta">Confidence: ${(d.confidence*100).toFixed(1)}% \u00B7 Action: ${escHtml(d.action)}</div>
        <div class="rec-diff-bar"><div class="rec-diff-fill" style="width:${(d.confidence*100).toFixed(1)}%"></div></div>
        <div style="font-size:11px;color:var(--text-muted)">${escHtml(d.reasoning || '')}</div>
      </div>`).join('');
    const recs = (a.recommendations || []).map(r =>
      `<li style="font-size:11px;color:var(--text-dim);margin-bottom:4px"><strong style="color:var(--text)">${escHtml(r.title)}</strong>: ${escHtml(r.detail)}</li>`
    ).join('');
    const reviewed = a.reviewed_by
      ? `<span style="color:var(--teal)">Reviewed</span> by ${escHtml(a.reviewed_by)} on ${fmtDate(a.reviewed_at)}`
      : '<span style="color:var(--text-muted)">Not yet reviewed</span>';
    return `
      <div style="border:1px solid var(--border);border-radius:10px;padding:16px;margin-bottom:14px;background:var(--surface2)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
          <div>
            <span style="font-size:13px;font-weight:700;color:var(--text)">${fmtDateTime(a.generated_at)}</span>
            <span style="font-size:11px;color:var(--text-muted);margin-left:10px">v${escHtml(a.model_version)}</span>
          </div>
          <div style="font-size:11px;color:var(--text-muted)">${reviewed}</div>
        </div>
        <div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">Confidence: ${(a.model_confidence*100).toFixed(1)}%</div>
        ${diffs}
        ${recs ? `<ul style="margin:8px 0 0 16px;padding:0">${recs}</ul>` : ''}
        ${a.physician_notes ? `<div style="font-size:11px;margin-top:8px;padding:8px;background:var(--surface);border-radius:6px;color:var(--text-dim)">
          <strong style="color:var(--text)">Physician Notes:</strong> ${escHtml(a.physician_notes)}</div>` : ''}
        <div style="font-size:10px;color:var(--text-muted);margin-top:10px;font-style:italic">${escHtml(a.disclaimer)}</div>
      </div>`;
  }).join('');
  body.innerHTML = cards;
}

async function renderAlertsHistory() {
  const data = await api.get(`/alerts?patient_id=${currentPatientId}&page=1&page_size=50`);
  const body = document.getElementById('rec-body');
  if (!data || !data.length) {
    body.innerHTML = '<div class="rec-no-data">No alerts found.</div>'; return;
  }
  const rows = data.map(a => {
    const ackBtn = a.status === 'pending'
      ? `<button class="rec-ack-btn" onclick="recAckAlert('${escHtml(a.id)}', this)">Acknowledge</button>`
      : '\u2014';
    return `
      <tr>
        <td>${fmtDateTime(a.triggered_at)}</td>
        <td>${badgeHtml(a.severity, a.severity)}</td>
        <td>${escHtml(a.alert_type || '\u2014')}</td>
        <td>${escHtml(a.title)}</td>
        <td>${escHtml(a.message)}</td>
        <td>${badgeHtml(a.status, a.status)}</td>
        <td>${ackBtn}</td>
      </tr>`;
  }).join('');
  body.innerHTML = `
    <div class="rec-table-wrap">
      <table class="rec-table">
        <thead>
          <tr>
            <th>Triggered At</th><th>Severity</th><th>Type</th>
            <th>Title</th><th>Message</th><th>Status</th><th>Action</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function recAckAlert(alertId, btn) {
  btn.disabled = true;
  btn.textContent = '\u2026';
  const result = await api.post(`/alerts/${alertId}/acknowledge`, {});
  if (result) {
    btn.closest('tr').querySelector('td:nth-child(6)').innerHTML = badgeHtml('acknowledged', 'acknowledged');
    btn.closest('td').textContent = '\u2014';
    addLog(`Alert ${alertId.slice(0,8)} acknowledged`, 'ok');
  } else {
    btn.disabled = false;
    btn.textContent = 'Acknowledge';
  }
}

// Close records modal on overlay click
document.getElementById('patientRecordsModal').addEventListener('click', function(e) {
  if (e.target === this) closePatientRecords();
});

window.addEventListener('resize', updateVitalsDisplay);
