import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut } from 'firebase/auth';
import { getFirestore, doc, getDoc, setDoc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { GoogleGenAI } from "@google/genai";

// ── Firebase Setup ─────────────────────────────────────────────────────────────
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

// ── AI Setup ──────────────────────────────────────────────────────────────────
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// ── State ─────────────────────────────────────────────────────────────────────
let currentUser = null;
let cachedConfig = null; // Stored SN connection
let currentPage = 0;
const PAGE_SIZE = 10;
let selectedIncidentId = null;
let filterState = '';
let instanceData = null; 

// ── DOM refs ──────────────────────────────────────────────────────────────────
const statusBadge   = document.getElementById('connection-status');
const incidentList  = document.getElementById('incident-list');
const createMsg     = document.getElementById('create-msg');
const editPanel     = document.getElementById('edit-panel');
const editMsg       = document.getElementById('edit-msg');
const pageInfo      = document.getElementById('page-info');
const btnPrev       = document.getElementById('btn-prev');
const btnNext       = document.getElementById('btn-next');

const mainNav       = document.getElementById('main-nav');
const userInfo      = document.getElementById('user-info');
const userPhoto     = document.getElementById('user-photo');
const userDisplayName = document.getElementById('user-display-name');
const btnLoginOpen  = document.getElementById('btn-login-open');

const viewLanding   = document.getElementById('view-landing');
const viewIncidents = document.getElementById('view-incidents');
const viewAnalysis  = document.getElementById('view-analysis');
const viewSettings  = document.getElementById('view-settings');
const navBtns       = document.querySelectorAll('.nav-btn');

// ── Helpers ───────────────────────────────────────────────────────────────────
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function apiFetch(path, options = {}) {
  const headers = { 
    'Content-Type': 'application/json',
    ...(cachedConfig && {
      'X-SN-Instance': cachedConfig.instance,
      'X-SN-User': cachedConfig.username,
      'X-SN-Pass': cachedConfig.password
    })
  };

  const res = await fetch(`/api${path}`, {
    headers,
    ...options,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ── Auth Logic ───────────────────────────────────────────────────────────────
async function login() {
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    console.error('Login failed', err);
    alert('Login failed. Please ensure popups are allowed.');
  }
}

async function logout() {
  await signOut(auth);
  window.location.reload();
}

document.getElementById('btn-login-open').addEventListener('click', login);
document.getElementById('btn-google-login').addEventListener('click', login);
document.getElementById('btn-logout').addEventListener('click', logout);

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (user) {
    btnLoginOpen.hidden = true;
    userInfo.hidden = false;
    mainNav.hidden = false;
    userPhoto.src = user.photoURL || '';
    userDisplayName.textContent = user.displayName;
    
    // Load config
    await syncConfig();
    if (!cachedConfig) {
      showView('settings');
    } else {
      showView('incidents');
      loadIncidents();
      checkHealth();
    }
  } else {
    btnLoginOpen.hidden = false;
    userInfo.hidden = true;
    mainNav.hidden = true;
    showView('landing');
  }
});

// ── Config Logic ──────────────────────────────────────────────────────────────
async function syncConfig() {
  if (!currentUser) return;
  try {
    const docRef = doc(db, 'userConfigs', currentUser.uid);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      cachedConfig = snap.data();
      document.getElementById('sn-instance').value = cachedConfig.instance;
      document.getElementById('sn-user').value = cachedConfig.username;
      document.getElementById('sn-pass').value = cachedConfig.password;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `userConfigs/${currentUser.uid}`);
  }
}

document.getElementById('btn-save-config').addEventListener('click', async () => {
  const instance = document.getElementById('sn-instance').value.trim();
  const username = document.getElementById('sn-user').value.trim();
  const password = document.getElementById('sn-pass').value.trim();
  const configMsg = document.getElementById('config-msg');
  const btn = document.getElementById('btn-save-config');

  if (!instance || !username || !password) {
    showMessage(configMsg, 'All fields are required.', 'error');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Verifying...';

  // Temporary local set for health check
  const oldConfig = cachedConfig;
  cachedConfig = { instance, username, password };

  try {
    const health = await apiFetch('/incidents/config/check');
    if (health.success) {
      // Save to Firestore
      const docRef = doc(db, 'userConfigs', currentUser.uid);
      await setDoc(docRef, {
        instance,
        username,
        password,
        userId: currentUser.uid,
        updatedAt: new Date().toISOString()
      });
      showMessage(configMsg, 'Connected and synchronized!', 'success');
      checkHealth();
    }
  } catch (err) {
    cachedConfig = oldConfig;
    showMessage(configMsg, `Connection failed: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Connect & Sync';
  }
});

// ── Navigation ──────────────────────────────────────────────────────────────
function showView(viewId) {
  [viewLanding, viewIncidents, viewAnalysis, viewSettings].forEach(v => v.hidden = true);
  const target = document.getElementById(`view-${viewId}`);
  if (target) target.hidden = false;
  
  navBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewId);
  });
}

navBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    showView(view);
    if (view === 'incidents') loadIncidents();
  });
});

// ── Analysis Logic ────────────────────────────────────────────────────────────
async function runAnalysis() {
  const resultsContainer = document.getElementById('analysis-results');
  const statsContainer   = document.getElementById('analysis-stats-container');
  const btn              = document.getElementById('btn-run-analysis');
  const btnAi            = document.getElementById('btn-ai-analysis');
  const aiControls       = document.getElementById('ai-controls');
  const tableSelect      = document.getElementById('select-analysis-table');

  resultsContainer.innerHTML = '<p class="empty-state">Analyzing instance components… This may take a moment.</p>';
  statsContainer.hidden = true;
  aiControls.hidden = true;
  btn.disabled = true;
  btnAi.disabled = true;

  try {
    const data = await apiFetch('/analysis/conflicts');
    instanceData = data; 
    
    document.getElementById('count-br').textContent = data.stats.businessRules;
    document.getElementById('count-up').textContent = data.stats.uiPolicies;
    document.getElementById('count-cs').textContent = data.stats.clientScripts;
    document.getElementById('count-si').textContent = data.stats.scriptIncludes;
    statsContainer.hidden = false;
    btnAi.disabled = false;

    const tables = Array.from(new Set([
      ...Object.keys(data.brByTable),
      ...Object.keys(data.upByTable),
      ...Object.keys(data.csByTable)
    ])).sort();

    tableSelect.innerHTML = tables.map(t => `<option value="${t}">${t}</option>`).join('');

    if (!data.conflicts.length) {
      resultsContainer.innerHTML = '<p class="empty-state">No major conflicts detected. Use "AI Deep Dive" for logic verification.</p>';
    } else {
      resultsContainer.innerHTML = data.conflicts.map(c => `
        <div class="conflict-card">
          <div class="conflict-header">
            <div class="conflict-title">${c.type}</div>
            <span class="conflict-severity severity-${c.severity}">${c.severity}</span>
          </div>
          <div class="conflict-table">Table: ${c.table}</div>
          <div class="conflict-desc">${c.description}</div>
          <div class="conflict-items">
            <ul>
              ${c.items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
            </ul>
          </div>
        </div>
      `).join('');
    }
  } catch (err) {
    resultsContainer.innerHTML = `<p class="empty-state" style="color:var(--danger)">Analysis failed: ${err.message}</p>`;
  } finally {
    btn.disabled = false;
  }
}

document.getElementById('btn-run-analysis').addEventListener('click', runAnalysis);
document.getElementById('btn-ai-analysis').addEventListener('click', () => {
    document.getElementById('ai-controls').hidden = !document.getElementById('ai-controls').hidden;
});

async function runAILogicProbe() {
    const table = document.getElementById('select-analysis-table').value;
    const resultsContainer = document.getElementById('analysis-results');
    const btn = document.getElementById('btn-ai-start');

    if (!instanceData) return;

    btn.disabled = true;
    btn.textContent = 'AI is Thinking…';
    resultsContainer.innerHTML = `<p class="empty-state">Gemini is analyzing scripts for <strong>${table}</strong>...</p>`;

    try {
        const brs = instanceData.brByTable[table] || [];
        const ups = instanceData.upByTable[table] || [];
        const css = instanceData.csByTable[table] || [];
        const sis = instanceData.scriptIncludes || [];

        const context = {
            table,
            businessRules: brs.map(r => ({ name: r.name, when: r.when, script: r.script })),
            uiPolicies: ups.map(p => ({ desc: p.short_description, conditions: p.conditions, script_true: p.script_true })),
            clientScripts: css.map(s => ({ name: s.name, type: s.type, script: s.script })),
            scriptIncludes: sis.slice(0, 10).map(i => ({ name: i.name, script: i.script })) 
        };

        const prompt = `Analyze ServiceNow components for table "${table}". Data: ${JSON.stringify(context)}. Format as HTML report.`;

        const response = await ai.models.generateContent({
            model: "gemini-3-flash-preview", 
            contents: [{ parts: [{ text: prompt }] }]
        });

        resultsContainer.innerHTML = `
            <div class="ai-report">
                <h3>AI Deep Dive Results for ${table}</h3>
                <div class="ai-report-content">${response.text}</div>
            </div>
        `;
    } catch (err) {
        resultsContainer.innerHTML = `<p class="empty-state" style="color:var(--danger)">AI Analysis failed: ${err.message}</p>`;
    } finally {
        btn.disabled = false;
        btn.textContent = 'Analyze Logic';
    }
}

document.getElementById('btn-ai-start').addEventListener('click', runAILogicProbe);

// ── Utils ─────────────────────────────────────────────────────────────────────
function showMessage(el, text, type = 'success') {
  el.textContent = text;
  el.className = `form-message ${type}`;
  setTimeout(() => { el.textContent = ''; el.className = 'form-message'; }, 4000);
}

function stateLabel(s) {
  return { 1: 'New', 2: 'In progress', 3: 'On hold', 6: 'Resolved', 7: 'Closed' }[s] || s;
}
function priorityLabel(p) {
  return { 1: 'P1 Critical', 2: 'P2 High', 3: 'P3 Moderate', 4: 'P4 Low', 5: 'P5 Planning' }[p] || `P${p}`;
}
function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}
function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

// ── Connection check ─────────────────────────────────────────────────────────
async function checkHealth() {
  if (!cachedConfig) return;
  statusBadge.textContent = 'Checking…';
  statusBadge.className = 'badge badge--checking';
  
  try {
    const data = await apiFetch('/incidents/config/check');
    if (data.success) {
      statusBadge.textContent = 'Connected ✅';
      statusBadge.className = 'badge badge--ok';
    } else throw new Error();
  } catch (err) {
    statusBadge.textContent = 'Disconnected ⚠️';
    statusBadge.className = 'badge badge--error';
  }
}

// ── Load incidents ────────────────────────────────────────────────────────────
async function loadIncidents() {
  if (!cachedConfig) return;
  incidentList.innerHTML = '<p class="empty-state">Loading…</p>';

  const params = new URLSearchParams({
    limit: PAGE_SIZE,
    offset: currentPage * PAGE_SIZE,
    ...(filterState && { state: filterState }),
  });

  try {
    const data = await apiFetch(`/incidents?${params}`);
    renderIncidents(data.incidents || []);
    updateStats(data.incidents || []);
    updatePagination(data.incidents?.length ?? 0);
  } catch (err) {
    incidentList.innerHTML = `<p class="empty-state" style="color:var(--danger)">Error: ${err.message}</p>`;
    updateStats([]);
  }
}

function renderIncidents(incidents) {
  if (!incidents.length) {
    incidentList.innerHTML = '<p class="empty-state">No incidents found.</p>';
    return;
  }
  incidentList.innerHTML = incidents.map(inc => {
    const state = inc.state?.value ?? inc.state;
    const priority = inc.priority?.value ?? inc.priority;
    const selected = inc.sys_id === selectedIncidentId ? ' selected' : '';
    
    const stateClass = state == '1' ? 'state-new' :
                       state == '2' ? 'state-prog' :
                       state == '6' ? 'state-res' : 'state-new';

    return `
      <div class="incident-row${selected}" data-id="${inc.sys_id}">
        <div><div class="inc-num">${inc.number || '—'}</div></div>
        <div>
          <div class="inc-desc">${escapeHtml(inc.short_description || '(No description)')}</div>
          <div class="inc-meta">Opened ${formatDate(inc.opened_at)} • ${priorityLabel(priority)}</div>
        </div>
        <div class="inc-badges"><span class="badge ${stateClass}">${stateLabel(state)}</span></div>
      </div>`;
  }).join('');
}

function updateStats(incidents) {
  const getVal = (i, key) => i[key]?.value ?? i[key];
  document.getElementById('stat-total').textContent  = incidents.length;
  document.getElementById('stat-open').textContent   = incidents.filter(i => getVal(i, 'state') == 1).length;
  document.getElementById('stat-inprog').textContent = incidents.filter(i => getVal(i, 'state') == 2).length;
  document.getElementById('stat-resolved').textContent = incidents.filter(i => getVal(i, 'state') == 6).length;
}

function updatePagination(count) {
  pageInfo.textContent = `Page ${currentPage + 1}`;
  btnPrev.disabled = currentPage === 0;
  btnNext.disabled = count < PAGE_SIZE;
}

async function selectIncident(row, id) {
  if (selectedIncidentId === id) {
    selectedIncidentId = null;
    editPanel.hidden = true;
    document.querySelectorAll('.incident-row').forEach(r => r.classList.remove('selected'));
    return;
  }

  selectedIncidentId = id;
  document.querySelectorAll('.incident-row').forEach(r => r.classList.toggle('selected', r.dataset.id === id));
  editPanel.hidden = false;
  editMsg.textContent = '';

  try {
    const data = await apiFetch(`/incidents/${id}`);
    const inc  = data.incident;
    document.getElementById('edit-number').textContent     = inc.number || id;
    document.getElementById('edit-short-desc').value       = inc.short_description || '';
    document.getElementById('edit-state').value            = inc.state?.value ?? inc.state ?? '1';
    document.getElementById('edit-priority').value         = inc.priority?.value ?? inc.priority ?? '3';
  } catch (err) {
    showMessage(editMsg, `Failed to load: ${err.message}`, 'error');
  }
}

document.getElementById('btn-create').addEventListener('click', async () => {
  const btn = document.getElementById('btn-create');
  const short_description = document.getElementById('short_desc').value.trim();
  const description       = document.getElementById('description').value.trim();
  const urgency           = document.getElementById('urgency').value;
  const impact            = document.getElementById('impact').value;

  if (!short_description) {
    showMessage(createMsg, 'Short description is required.', 'error');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Creating…';

  try {
    const data = await apiFetch('/incidents', {
      method: 'POST',
      body: JSON.stringify({ short_description, description, urgency, impact }),
    });
    showMessage(createMsg, `Incident ${data.incident.number} created.`, 'success');
    document.getElementById('short_desc').value  = '';
    document.getElementById('description').value = '';
    currentPage = 0;
    loadIncidents();
  } catch (err) {
    showMessage(createMsg, err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Submit Incident';
  }
});

document.getElementById('btn-update').addEventListener('click', async () => {
  if (!selectedIncidentId) return;
  const btn = document.getElementById('btn-update');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    await apiFetch(`/incidents/${selectedIncidentId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        short_description: document.getElementById('edit-short-desc').value.trim(),
        state:             document.getElementById('edit-state').value,
        priority:          document.getElementById('edit-priority').value,
      }),
    });
    showMessage(editMsg, 'Incident updated.', 'success');
    loadIncidents();
  } catch (err) {
    showMessage(editMsg, err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save changes';
  }
});

document.getElementById('btn-delete').addEventListener('click', async () => {
  if (!selectedIncidentId || !confirm('Delete this?')) return;
  const btn = document.getElementById('btn-delete');
  btn.disabled = true;
  try {
    await apiFetch(`/incidents/${selectedIncidentId}`, { method: 'DELETE' });
    editPanel.hidden = true;
    selectedIncidentId = null;
    loadIncidents();
  } catch (err) {
    showMessage(editMsg, err.message, 'error');
    btn.disabled = false;
  }
});

document.getElementById('btn-cancel').addEventListener('click', () => {
  editPanel.hidden = true;
  selectedIncidentId = null;
  document.querySelectorAll('.incident-row').forEach(r => r.classList.remove('selected'));
});

btnPrev.addEventListener('click', () => { currentPage--; loadIncidents(); });
btnNext.addEventListener('click', () => { currentPage++; loadIncidents(); });

document.getElementById('filter-state').addEventListener('change', e => {
  filterState = e.target.value;
  currentPage = 0;
  loadIncidents();
});
document.getElementById('btn-refresh').addEventListener('click', loadIncidents);

incidentList.addEventListener('click', (e) => {
  const row = e.target.closest('.incident-row');
  if (row) selectIncident(row, row.dataset.id);
});

// Initial health check
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if(error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
testConnection();
