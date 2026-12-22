/**
 * Yimaru Consulting — AI-Powered Content Management System
 * Admin Panel Client Application
 */

// Application State
const state = {
  token: localStorage.getItem('yimaru_admin_token') || null,
  user: null,
  activeTab: 'dashboard',
  selectedAiFile: null,
  currentReviewItem: null, // { type: 'country' | 'scholarship', data: {}, original: {}, missingFields: [] }
  activeLangIdx: 0, // 0: en, 1: am, 2: om, 3: ti
  showSideBySide: false,
  countries: [],
  scholarships: [],
  leads: [],
  chatLogs: [],
  aiNotes: [],
  asstSubtab: 'chats',
  stats: null,
  config: null
};

// Flag fallback mapping
const FLAGS = {
  us: '', ca: '', uk: '', de: '', it: '', hu: '',
  pl: '', tr: '', cn: '', my: '', au: '', ie: '',
  se: '', fi: '', fr: '', eu: '', multi: '🌐'
};

const LANG_NAMES = ['English', 'Amharic (አማርኛ)', 'Afaan Oromoo', 'Tigrinya (ትግርኛ)'];

// ==============================================================================
// 1. INITIALIZATION & AUTH
// ==============================================================================

document.addEventListener('DOMContentLoaded', () => {
  initEventListeners();
  checkAuth();
});

async function api(path, options = {}) {
  const headers = options.headers || {};
  if (state.token) {
    headers['Authorization'] = `Bearer ${state.token}`;
  }
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, { ...options, headers });
  if (res.status === 401) {
    handleLogout();
    throw new Error('Session expired or unauthorized. Please log in again.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}: Request failed`);
  }
  return data;
}

async function checkAuth() {
  if (!state.token) {
    showAuthScreen();
    return;
  }

  try {
    const res = await api('/api/auth/me');
    state.user = res.user;
    updateUserUI();
    showAppScreen();
    loadDashboard();
    checkSystemConfig();
  } catch (err) {
    showAuthScreen();
  }
}

function showAuthScreen() {
  document.getElementById('auth-screen').style.display = 'flex';
  document.getElementById('app-screen').style.display = 'none';
}

function showAppScreen() {
  document.getElementById('auth-screen').style.display = 'none';
  document.getElementById('app-screen').style.display = 'flex';
}

function updateUserUI() {
  if (!state.user) return;
  document.getElementById('user-name').textContent = state.user.name || state.user.email;
  document.getElementById('user-role').textContent = state.user.role === 'super_admin' ? 'Super Admin' : 'Content Admin';
  document.getElementById('user-avatar').textContent = (state.user.name || state.user.email)[0].toUpperCase();
}

function handleLogout() {
  localStorage.removeItem('yimaru_admin_token');
  state.token = null;
  state.user = null;
  showAuthScreen();
  showToast('Logged out successfully', 'info');
}

// ==============================================================================
// 2. EVENT LISTENERS
// ==============================================================================

function initEventListeners() {
  // Login Form
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const errBox = document.getElementById('login-error');
    errBox.style.display = 'none';

    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });

      state.token = res.token;
      state.user = res.user;
      localStorage.setItem('yimaru_admin_token', res.token);
      updateUserUI();
      showAppScreen();
      loadDashboard();
      checkSystemConfig();
      showToast('Welcome back, ' + (state.user.name || 'Admin') + '!', 'success');
    } catch (err) {
      errBox.textContent = err.message;
      errBox.style.display = 'block';
    }
  });

  // Logout
  document.getElementById('logout-btn').addEventListener('click', handleLogout);

  // Sidebar Nav Tabs
  document.querySelectorAll('.sidebar-nav .nav-item[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Quick action buttons
  document.getElementById('quick-ai-btn').addEventListener('click', () => switchTab('ai-upload'));
  document.getElementById('dash-btn-ai').addEventListener('click', () => switchTab('ai-upload'));
  document.getElementById('dash-btn-new-country').addEventListener('click', () => startNewItem('country'));
  document.getElementById('dash-btn-new-sch').addEventListener('click', () => startNewItem('scholarship'));
  document.getElementById('btn-add-country').addEventListener('click', () => startNewItem('country'));
  document.getElementById('btn-add-scholarship').addEventListener('click', () => startNewItem('scholarship'));

  // AI Upload Mode Tabs
  document.querySelectorAll('.ai-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.ai-tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.ai-input-pane').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('ai-input-' + btn.dataset.inputMode).classList.add('active');
    });
  });

  // Drag & Drop
  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('file-input');

  ['dragenter', 'dragover'].forEach(name => {
    dropZone.addEventListener(name, (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach(name => {
    dropZone.addEventListener(name, (e) => { e.preventDefault(); dropZone.classList.remove('dragover'); });
  });

  dropZone.addEventListener('drop', (e) => {
    if (e.dataTransfer.files.length) {
      handleSelectedFile(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      handleSelectedFile(e.target.files[0]);
    }
  });

  // Run AI Ingestion
  document.getElementById('btn-run-ai').addEventListener('click', runAiProcessing);

  // Review Screen Controls
  document.getElementById('review-back-btn').addEventListener('click', () => {
    switchTab(state.currentReviewItem?.type === 'country' ? 'countries' : 'scholarships');
  });

  document.querySelectorAll('.lang-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.lang-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      state.activeLangIdx = parseInt(pill.dataset.langIdx, 10);
      renderReviewFields();
    });
  });

  document.getElementById('toggle-side-by-side').addEventListener('change', (e) => {
    state.showSideBySide = e.target.checked;
    renderReviewFields();
  });

  document.getElementById('review-btn-save-draft').addEventListener('click', () => saveCurrentReview('draft'));
  document.getElementById('review-btn-request-review').addEventListener('click', () => saveCurrentReview('needs_review'));
  document.getElementById('review-btn-publish').addEventListener('click', () => saveCurrentReview('published'));
  document.getElementById('review-btn-archive').addEventListener('click', () => saveCurrentReview('archived'));

  // Search & Filter listeners
  document.getElementById('countries-search').addEventListener('input', renderCountriesTable);
  document.getElementById('countries-filter-status').addEventListener('change', renderCountriesTable);
  document.getElementById('countries-filter-region').addEventListener('change', renderCountriesTable);

  document.getElementById('scholarships-search').addEventListener('input', renderScholarshipsTable);
  document.getElementById('scholarships-filter-status').addEventListener('change', renderScholarshipsTable);
  document.getElementById('scholarships-filter-level').addEventListener('change', renderScholarshipsTable);
  document.getElementById('scholarships-filter-coverage').addEventListener('change', renderScholarshipsTable);

  document.getElementById('leads-search').addEventListener('input', renderLeadsTable);
  document.getElementById('leads-filter-crm')?.addEventListener('change', renderLeadsTable);
  document.getElementById('leads-show-duplicates').addEventListener('change', renderLeadsTable);
  document.getElementById('leads-table-body').addEventListener('click', (e) => {
    const button = e.target.closest('button[data-lead-action]');
    if (!button) return;
    const leadId = button.dataset.leadId;
    if (button.dataset.leadAction === 'view') window.viewLeadDetails(leadId);
    if (button.dataset.leadAction === 'delete') window.deleteLead(leadId);
    if (button.dataset.leadAction === 'sync') window.syncLeadToCrm(leadId);
  });

  // Settings form
  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const settings = {
      phone: document.getElementById('set-phone').value.trim(),
      email: document.getElementById('set-email').value.trim(),
      telegram: document.getElementById('set-telegram').value.trim(),
      whatsapp: document.getElementById('set-whatsapp').value.trim()
    };

    try {
      await api('/api/site-content/settings', {
        method: 'PUT',
        body: JSON.stringify({ value: settings })
      });
      showToast('Contact settings updated successfully!', 'success');
    } catch (err) {
      showToast('Failed to update settings: ' + err.message, 'error');
    }
  });

  // Modal close
  document.getElementById('lead-modal-close').addEventListener('click', () => {
    document.getElementById('lead-modal').style.display = 'none';
  });

  // AI Assistant Subtab buttons
  document.querySelectorAll('.subtab-btn[data-asst-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchAsstSubtab(btn.dataset.asstTab));
  });

  // Assistant filters
  document.getElementById('asst-lang-filter')?.addEventListener('change', renderChatLogsTable);
  document.getElementById('asst-flagged-filter')?.addEventListener('change', renderChatLogsTable);
  document.getElementById('chat-logs-tbody')?.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-chat-action]');
    if (!button) return;
    if (button.dataset.chatAction === 'flag') {
      window.toggleFlagChatLog(button.dataset.chatId, button.dataset.flagged === 'true');
    }
    if (button.dataset.chatAction === 'review') {
      window.markReviewedChatLog(button.dataset.chatId);
    }
  });

  // Feed AI Form submit
  document.getElementById('feed-ai-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('feed-note-title').value.trim();
    const body = document.getElementById('feed-note-body').value.trim();
    const source = document.getElementById('feed-note-source').value.trim();

    if (!title || !body) {
      showToast('Title and body are required', 'error');
      return;
    }

    try {
      const res = await api('/api/ai/notes', {
        method: 'POST',
        body: JSON.stringify({ title, body, source })
      });
      state.aiNotes.push(res.note);
      showToast('✓ Knowledge note saved and absorbed by AI', 'success');
      document.getElementById('feed-ai-form').reset();
      switchAsstSubtab('notes');
      renderAiNotesTable();
    } catch (err) {
      showToast('Failed to save knowledge note: ' + err.message, 'error');
    }
  });
}

function handleSelectedFile(file) {
  state.selectedAiFile = file;
  const tag = document.getElementById('selected-file-name');
  tag.textContent = `Selected: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
  tag.style.display = 'inline-block';
}

function switchTab(tabId) {
  state.activeTab = tabId;

  document.querySelectorAll('.sidebar-nav .nav-item').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });

  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  const targetPane = document.getElementById('tab-' + tabId);
  if (targetPane) targetPane.classList.add('active');

  const titles = {
    'dashboard': ['Dashboard', 'Overview of portal content, pipeline, and activity'],
    'ai-upload': ['AI Content Studio', 'Automated extraction & 4-language translation'],
    'review-publish': ['Content Review & Publishing', 'Inspect extracted fields, verify facts, and approve publication'],
    'countries': ['Study Destinations', 'Manage destination country guides and student visa facts'],
    'scholarships': ['Scholarships & Funding', 'Manage scholarships, eligibility criteria, and open deadlines'],
    'leads': ['Student Assessment Leads', 'Student qualification submissions from the website checker'],
    'assistant': ['AI Chat Assistant', 'Knowledge base, student conversations, and live grounding preview'],
    'settings': ['System & Configuration', 'Database status, AI engine health, and portal settings']
  };

  const [t, s] = titles[tabId] || ['Yimaru CMS', ''];
  document.getElementById('page-title').textContent = t;
  document.getElementById('page-subtitle').textContent = s;

  if (tabId === 'dashboard') loadDashboard();
  if (tabId === 'countries') loadCountries();
  if (tabId === 'scholarships') loadScholarships();
  if (tabId === 'leads') loadLeads();
  if (tabId === 'assistant') loadAssistantData();
  if (tabId === 'settings') checkSystemConfig();
}

// ==============================================================================
// 3. DASHBOARD & SYSTEM STATUS
// ==============================================================================

async function loadDashboard() {
  try {
    const stats = await api('/api/stats');
    state.stats = stats;

    document.getElementById('stat-countries-total').textContent = stats.countries.total;
    document.getElementById('stat-countries-pub').textContent = `${stats.countries.published} published`;
    document.getElementById('stat-countries-draft').textContent = `${stats.countries.draft} drafts`;

    document.getElementById('stat-scholarships-total').textContent = stats.scholarships.total;
    document.getElementById('stat-scholarships-pub').textContent = `${stats.scholarships.published} published`;
    document.getElementById('stat-scholarships-draft').textContent = `${stats.scholarships.draft} drafts`;

    document.getElementById('stat-leads-total').textContent = stats.leads.total;
    document.getElementById('stat-leads-new').textContent = `${stats.leads.new} new submissions`;

    const needsReviewTotal = (stats.countries.needs_review || 0) + (stats.scholarships.needs_review || 0);
    document.getElementById('stat-review-total').textContent = needsReviewTotal;

    // Sidebar badges
    document.getElementById('nav-count-countries').textContent = stats.countries.total;
    document.getElementById('nav-count-scholarships').textContent = stats.scholarships.total;
    document.getElementById('nav-count-leads').textContent = stats.leads.total;
    const chatBadge = document.getElementById('nav-count-chat');
    if (chatBadge && stats.chat) {
      chatBadge.textContent = stats.chat.total;
    }

    // Update Needs Attention Panel
    const unsyncedCount = stats.leads.unsynced || 0;
    const flaggedCount = stats.chat ? stats.chat.flagged : 0;
    const draftsCount = (stats.countries.draft || 0) + (stats.scholarships.draft || 0);

    const unsyncedEl = document.getElementById('dash-unsynced-leads-txt');
    if (unsyncedEl) {
      unsyncedEl.textContent = unsyncedCount > 0 ? `${unsyncedCount} leads pending sync to Yimaru CRM` : 'All leads synced to CRM';
      unsyncedEl.className = unsyncedCount > 0 ? 'text-warning' : 'text-success';
    }

    const flaggedEl = document.getElementById('dash-flagged-chat-txt');
    if (flaggedEl) {
      flaggedEl.textContent = flaggedCount > 0 ? `${flaggedCount} flagged answers need review` : 'No flagged replies';
      flaggedEl.className = flaggedCount > 0 ? 'text-warning' : 'text-success';
    }

    const draftsEl = document.getElementById('dash-drafts-txt');
    if (draftsEl) {
      draftsEl.textContent = draftsCount > 0 ? `${draftsCount} drafts ready for review` : 'No pending drafts';
      draftsEl.className = draftsCount > 0 ? 'text-warning' : 'text-success';
    }

    const badgeEl = document.getElementById('dash-attention-badge');
    if (badgeEl) {
      const totalAttention = unsyncedCount + flaggedCount + draftsCount;
      if (totalAttention > 0) {
        badgeEl.textContent = `${totalAttention} items`;
        badgeEl.style.background = '#fef3c7';
        badgeEl.style.color = '#b45309';
      } else {
        badgeEl.textContent = 'All clear';
        badgeEl.style.background = '#dcfce7';
        badgeEl.style.color = '#15803d';
      }
    }
    document.getElementById('nav-count-leads').textContent = stats.leads.total;

    // Database pill
    const pillText = document.getElementById('db-status-text');
    const pillDot = document.querySelector('#db-status-pill .status-dot');
    if (stats.isSupabaseConnected) {
      pillText.textContent = 'Supabase Connected';
      pillDot.className = 'status-dot green';
    } else {
      pillText.textContent = 'Local DB Store (Ready)';
      pillDot.className = 'status-dot green';
    }
  } catch (err) {
    console.error('Failed to load stats:', err);
  }
}

async function checkSystemConfig() {
  try {
    const cfg = await api('/api/config');
    state.config = cfg;

    const supaStatus = document.getElementById('cfg-supabase-status');
    const supaBadge = document.getElementById('cfg-supabase-badge');
    if (cfg.isSupabaseConfigured) {
      supaStatus.textContent = `Connected to Supabase (${cfg.supabaseUrl})`;
      supaBadge.textContent = 'LIVE';
      supaBadge.className = 'badge badge-success';
    } else {
      supaStatus.textContent = 'Operating with high-fidelity local persistent store (supabase/seed.json)';
      supaBadge.textContent = 'STANDALONE';
      supaBadge.className = 'badge badge-info';
    }

    const aiStatus = document.getElementById('cfg-ai-status');
    const aiBadge = document.getElementById('cfg-ai-badge');
    if (cfg.hasAiConfigured) {
      aiStatus.textContent = 'Cloud AI Provider (Gemini / OpenAI API) configured with multilingual synthesis';
      aiBadge.textContent = 'CLOUD AI';
      aiBadge.className = 'badge badge-success';
    } else {
      aiStatus.textContent = 'Smart heuristic rule-based translation & schema extraction engine (Offline Ready)';
      aiBadge.textContent = 'HEURISTIC';
      aiBadge.className = 'badge badge-warning';
    }
  } catch (err) {
    console.warn('Config check failed:', err);
  }
}

// ==============================================================================
// 4. AI CONTENT INGESTION PIPELINE
// ==============================================================================

async function runAiProcessing() {
  const activeModeBtn = document.querySelector('.ai-tab-btn.active');
  const mode = activeModeBtn ? activeModeBtn.dataset.inputMode : 'file';
  const contentType = document.querySelector('input[name="ai-content-type"]:checked').value;

  const statusBox = document.getElementById('ai-processing-status');
  const errorBox = document.getElementById('ai-error-box');
  const runBtn = document.getElementById('btn-run-ai');

  errorBox.style.display = 'none';
  statusBox.style.display = 'flex';
  runBtn.disabled = true;

  try {
    let result;

    if (mode === 'file') {
      if (!state.selectedAiFile) {
        throw new Error('Please select or drop a PDF, Word DOCX, or TXT document.');
      }
      const formData = new FormData();
      formData.append('file', state.selectedAiFile);
      formData.append('contentType', contentType);

      result = await api('/api/ai/upload', {
        method: 'POST',
        body: formData
      });
    } else if (mode === 'url') {
      const url = document.getElementById('ai-url-input').value.trim();
      if (!url) throw new Error('Please enter a valid website URL.');

      result = await api('/api/ai/upload', {
        method: 'POST',
        body: JSON.stringify({ url, contentType })
      });
    } else if (mode === 'text') {
      const text = document.getElementById('ai-text-input').value.trim();
      if (!text || text.length < 20) throw new Error('Please paste sufficient text content for analysis.');

      result = await api('/api/ai/upload', {
        method: 'POST',
        body: JSON.stringify({ text, contentType })
      });
    }

    showToast('AI analysis & 4-language translation completed!', 'success');

    // Prepare item for review
    state.currentReviewItem = {
      type: result.contentType,
      data: result.data,
      original: JSON.parse(JSON.stringify(result.data)),
      missingFields: result.missingFields || [],
      sourceMetadata: result.sourceMetadata || {},
      status: 'draft',
      isNew: true
    };

    // Switch to Review & Publishing screen
    loadReviewScreen();
    switchTab('review-publish');

  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.style.display = 'block';
  } finally {
    statusBox.style.display = 'none';
    runBtn.disabled = false;
  }
}

// ==============================================================================
// 5. CONTENT REVIEW & PUBLISHING WORKFLOW
// ==============================================================================

function loadReviewScreen() {
  const item = state.currentReviewItem;
  if (!item) return;

  document.getElementById('review-title').textContent = 
    `Review: ${item.type === 'country' ? (item.data.name?.[0] || item.data.id) : (item.data.name || item.data.id)}`;

  const typeBadge = document.getElementById('review-type-badge');
  typeBadge.textContent = item.type.toUpperCase();
  typeBadge.className = 'badge ' + (item.type === 'country' ? 'badge-info' : 'badge-primary');

  const statusBadge = document.getElementById('review-status-badge');
  statusBadge.textContent = (item.status || 'draft').toUpperCase().replace('_', ' ');
  statusBadge.className = 'badge ' + getStatusBadgeClass(item.status || 'draft');

  const sourceInfo = document.getElementById('review-source-info');
  const src = item.sourceMetadata?.filename || item.sourceMetadata?.sourceUrl || 'Manual Entry';
  sourceInfo.textContent = `Source: ${src}`;

  // Warnings Box
  const warnBox = document.getElementById('review-warnings-box');
  const warnList = document.getElementById('review-warnings-list');
  warnList.innerHTML = '';

  if (item.missingFields && item.missingFields.length > 0) {
    warnBox.style.display = 'flex';
    item.missingFields.forEach(f => {
      const li = document.createElement('li');
      li.textContent = `Field "${f.replace('_', ' ')}" could not be verified from the source. Please check and complete.`;
      warnList.appendChild(li);
    });
  } else {
    warnBox.style.display = 'none';
  }

  renderReviewFields();
}

function renderReviewFields() {
  const item = state.currentReviewItem;
  if (!item) return;

  const container = document.getElementById('review-editor-content');
  const langIdx = state.activeLangIdx;
  const showSide = state.showSideBySide && langIdx !== 0;

  if (item.type === 'country') {
    renderCountryReviewFields(container, item.data, langIdx, showSide);
  } else {
    renderScholarshipReviewFields(container, item.data, langIdx, showSide);
  }
}

/**
 * Render fields for Country review
 */
function renderCountryReviewFields(container, d, langIdx, showSide) {
  let html = `
    <div class="form-grid-3 mb-24">
      <div class="form-group">
        <label>Unique Slug ID</label>
        <input type="text" id="rf-id" value="${esc(d.id || '')}">
      </div>
      <div class="form-group">
        <label>Two-Letter Flag Code</label>
        <input type="text" id="rf-f" value="${esc(d.f || '')}" maxlength="4" placeholder="e.g. de, pl, us">
      </div>
      <div class="form-group">
        <label>Region</label>
        <select id="rf-reg">
          <option value="eu" ${d.reg === 'eu' ? 'selected' : ''}>Europe (eu)</option>
          <option value="am" ${d.reg === 'am' ? 'selected' : ''}>Americas (am)</option>
          <option value="as" ${d.reg === 'as' ? 'selected' : ''}>Asia (as)</option>
          <option value="me" ${d.reg === 'me' ? 'selected' : ''}>Middle East (me)</option>
        </select>
      </div>
    </div>
  `;

  // Multilingual: Country Name
  html += renderMultiLangField({
    field: 'name',
    label: 'Country Name',
    currentVal: d.name?.[langIdx] || '',
    enVal: d.name?.[0] || '',
    showSide,
    langIdx
  });

  // Multilingual: Short Tagline
  html += renderMultiLangField({
    field: 'tag',
    label: 'Compelling Tagline',
    currentVal: d.tag?.[langIdx] || '',
    enVal: d.tag?.[0] || '',
    showSide,
    langIdx
  });

  // Multilingual: Full Guide Description
  html += renderMultiLangField({
    field: 'desc',
    label: 'Destination Overview & Guide',
    currentVal: d.desc?.[langIdx] || '',
    enVal: d.desc?.[0] || '',
    isTextarea: true,
    showSide,
    langIdx
  });

  // Facts Grid (Tuition, Living, English, Work)
  html += `
    <div class="form-grid-2 mb-24">
      <div class="form-group">
        <label>Tuition Fees</label>
        <input type="text" id="rf-tu" value="${esc(d.tu || '')}" placeholder="e.g. €2,000–5,000/yr">
      </div>
      <div class="form-group">
        <label>Estimated Living Cost</label>
        <input type="text" id="rf-li" value="${esc(d.li || '')}" placeholder="e.g. €600–900/mo">
      </div>
      <div class="form-group">
        <label>English Requirement</label>
        <input type="text" id="rf-en" value="${esc(typeof d.en === 'string' ? d.en : (d.en?.[langIdx] || d.en?.[0] || ''))}">
      </div>
      <div class="form-group">
        <label>Visa Processing Time</label>
        <input type="text" id="rf-facts-pr" value="${esc(d.facts?.pr || '4–8 weeks')}">
      </div>
    </div>
  `;

  // Multilingual: Work Rights
  html += renderMultiLangField({
    field: 'wk',
    label: 'Work Rights Summary',
    currentVal: d.wk?.[langIdx] || '',
    enVal: d.wk?.[0] || '',
    showSide,
    langIdx
  });

  // Multilingual: Post-Study Work
  html += renderMultiLangField({
    field: 'work',
    label: 'Post-Graduation Work Rights',
    currentVal: d.work?.[langIdx] || '',
    enVal: d.work?.[0] || '',
    isTextarea: true,
    showSide,
    langIdx
  });

  // Top Universities & Popular Fields
  html += `
    <div class="form-grid-2 mb-24">
      <div class="form-group">
        <label>Top Universities (comma-separated)</label>
        <input type="text" id="rf-unis" value="${esc((d.unis || []).join(', '))}">
      </div>
      <div class="form-group">
        <label>Popular Study Fields (comma-separated)</label>
        <input type="text" id="rf-fields" value="${esc((d.fields || []).join(', '))}">
      </div>
    </div>
  `;

  // Student Visa & Steps
  html += `
    <div class="form-group mb-24">
      <label>Visa Requirement Summary</label>
      <input type="text" id="rf-visa" value="${esc(d.visa || '')}">
    </div>
    <div class="form-group mb-24">
      <label>Application Steps (one per line)</label>
      <textarea id="rf-steps" rows="3">${esc((d.steps || []).join('\n'))}</textarea>
    </div>
  `;

  container.innerHTML = html;
  wireFieldListeners();
}

/**
 * Render fields for Scholarship review
 */
function renderScholarshipReviewFields(container, d, langIdx, showSide) {
  let html = `
    <div class="form-grid-3 mb-24">
      <div class="form-group">
        <label>Scholarship ID / Slug</label>
        <input type="text" id="rf-id" value="${esc(d.id || '')}">
      </div>
      <div class="form-group">
        <label>Scholarship Official Name</label>
        <input type="text" id="rf-name" value="${esc(d.name || '')}">
      </div>
      <div class="form-group">
        <label>Short Code</label>
        <input type="text" id="rf-code" value="${esc(d.code || '')}" placeholder="e.g. DAAD, CHEV">
      </div>
    </div>

    <div class="form-grid-3 mb-24">
      <div class="form-group">
        <label>Funding Coverage</label>
        <select id="rf-cov">
          <option value="full" ${d.cov === 'full' ? 'selected' : ''}>Full Funding (Full Tuition + Stipend)</option>
          <option value="part" ${d.cov === 'part' ? 'selected' : ''}>Partial Funding</option>
        </select>
      </div>
      <div class="form-group">
        <label>Education Levels (comma-separated: ba, ma, phd)</label>
        <input type="text" id="rf-lv" value="${esc((d.lv || []).join(', '))}">
      </div>
      <div class="form-group">
        <label>Destination Flags (e.g. de, uk, eu)</label>
        <input type="text" id="rf-fl" value="${esc((d.fl || []).join(', '))}">
      </div>
    </div>
  `;

  // Multilingual: Coverage Details
  html += renderMultiLangField({
    field: 'covers',
    label: 'Funding Coverage Details',
    currentVal: d.covers?.[langIdx] || '',
    enVal: d.covers?.[0] || '',
    showSide,
    langIdx
  });

  // Multilingual: Application Window
  html += renderMultiLangField({
    field: 'win',
    label: 'Application Window / Deadlines',
    currentVal: d.win?.[langIdx] || '',
    enVal: d.win?.[0] || '',
    showSide,
    langIdx
  });

  // Multilingual: Eligibility (Who can apply)
  html += renderMultiLangField({
    field: 'who-0',
    label: 'Primary Eligibility Requirement',
    currentVal: d.who?.[0]?.[langIdx] || (Array.isArray(d.who?.[0]) ? d.who[0][langIdx] : d.who?.[langIdx] || ''),
    enVal: d.who?.[0]?.[0] || (Array.isArray(d.who?.[0]) ? d.who[0][0] : d.who?.[0] || ''),
    showSide,
    langIdx
  });

  // Multilingual: Strategic Advisor Note
  html += renderMultiLangField({
    field: 'note',
    label: 'Advisor Tip / Selection Insight',
    currentVal: d.note?.[langIdx] || '',
    enVal: d.note?.[0] || '',
    isTextarea: true,
    showSide,
    langIdx
  });

  // Official URL
  html += `
    <div class="form-group mb-24">
      <label>Official Application URL</label>
      <input type="url" id="rf-url" value="${esc(d.url || '')}" placeholder="https://...">
    </div>
  `;

  container.innerHTML = html;
  wireFieldListeners();
}

/**
 * Helper to render multilingual field block with side-by-side comparison and per-field regeneration
 */
function renderMultiLangField({ field, label, currentVal, enVal, isTextarea = false, showSide, langIdx }) {
  const langTag = LANG_NAMES[langIdx];
  const regenBtn = langIdx !== 0 ? `
    <button type="button" class="btn-regen" data-regen-field="${field}" data-regen-lang="${['en','am','om','ti'][langIdx]}">
      🔄 Regenerate in ${langTag.split(' ')[0]}
    </button>
  ` : '';

  if (showSide) {
    return `
      <div class="field-review-block">
        <div class="field-header">
          <span class="field-title">${label}</span>
          <div class="field-actions">${regenBtn}</div>
        </div>
        <div class="side-by-side-grid">
          <div class="original-source-box">
            <span class="original-label"> English Source</span>
            <div>${esc(enVal)}</div>
          </div>
          <div>
            <span class="original-label"> ${langTag}</span>
            ${isTextarea 
              ? `<textarea class="rf-multi" data-field="${field}" data-lang-idx="${langIdx}" rows="3">${esc(currentVal)}</textarea>`
              : `<input type="text" class="rf-multi" data-field="${field}" data-lang-idx="${langIdx}" value="${esc(currentVal)}">`
            }
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="field-review-block">
      <div class="field-header">
        <span class="field-title">${label} (${langTag})</span>
        <div class="field-actions">${regenBtn}</div>
      </div>
      ${isTextarea 
        ? `<textarea class="rf-multi" data-field="${field}" data-lang-idx="${langIdx}" rows="3">${esc(currentVal)}</textarea>`
        : `<input type="text" class="rf-multi" data-field="${field}" data-lang-idx="${langIdx}" value="${esc(currentVal)}">`
      }
    </div>
  `;
}

function wireFieldListeners() {
  const item = state.currentReviewItem;
  if (!item) return;

  // Listen to multilingual field input changes
  document.querySelectorAll('.rf-multi').forEach(el => {
    el.addEventListener('input', (e) => {
      const field = e.target.dataset.field;
      const langIdx = parseInt(e.target.dataset.langIdx, 10);
      const val = e.target.value;

      if (field.startsWith('who-')) {
        const whoIdx = parseInt(field.split('-')[1], 10);
        if (!item.data.who) item.data.who = [];
        if (!item.data.who[whoIdx]) item.data.who[whoIdx] = ['', '', '', ''];
        item.data.who[whoIdx][langIdx] = val;
      } else {
        if (!item.data[field]) item.data[field] = ['', '', '', ''];
        item.data[field][langIdx] = val;
      }
    });
  });

  // Listen to regenerate translation button clicks
  document.querySelectorAll('.btn-regen').forEach(btn => {
    btn.addEventListener('click', async () => {
      const field = btn.dataset.regenField;
      const lang = btn.dataset.regenLang;
      btn.disabled = true;
      btn.textContent = '⏳ Translating...';

      try {
        let textEn = '';
        if (field.startsWith('who-')) {
          const whoIdx = parseInt(field.split('-')[1], 10);
          textEn = item.data.who?.[whoIdx]?.[0] || '';
        } else {
          textEn = item.data[field]?.[0] || '';
        }

        const res = await api('/api/ai/regenerate-translation', {
          method: 'POST',
          body: JSON.stringify({
            field,
            lang,
            textEn,
            context: `${item.type}: ${item.data.name?.[0] || item.data.name}`
          })
        });

        const langIdx = ['en', 'am', 'om', 'ti'].indexOf(lang);
        if (field.startsWith('who-')) {
          const whoIdx = parseInt(field.split('-')[1], 10);
          item.data.who[whoIdx][langIdx] = res.translation;
        } else {
          item.data[field][langIdx] = res.translation;
        }

        renderReviewFields();
        showToast(`Translation updated for ${lang.toUpperCase()}`, 'success');
      } catch (err) {
        showToast('Translation error: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function syncReviewFormData() {
  const item = state.currentReviewItem;
  if (!item) return;

  const d = item.data;
  d.id = (document.getElementById('rf-id')?.value || d.id || '').trim().toLowerCase();

  if (item.type === 'country') {
    d.f = (document.getElementById('rf-f')?.value || d.f || 'eu').trim().toLowerCase();
    d.reg = document.getElementById('rf-reg')?.value || d.reg || 'eu';
    d.tu = document.getElementById('rf-tu')?.value || d.tu || '';
    d.li = document.getElementById('rf-li')?.value || d.li || '';
    d.en = document.getElementById('rf-en')?.value || d.en || '';
    d.visa = document.getElementById('rf-visa')?.value || d.visa || '';

    const unisStr = document.getElementById('rf-unis')?.value || '';
    d.unis = unisStr.split(',').map(s => s.trim()).filter(Boolean);

    const fieldsStr = document.getElementById('rf-fields')?.value || '';
    d.fields = fieldsStr.split(',').map(s => s.trim()).filter(Boolean);

    const stepsStr = document.getElementById('rf-steps')?.value || '';
    d.steps = stepsStr.split('\n').map(s => s.trim()).filter(Boolean);

    if (!d.facts) d.facts = {};
    d.facts.pr = document.getElementById('rf-facts-pr')?.value || d.facts.pr || '4–8 weeks';
    d.facts.tu = d.tu;
    d.facts.li = d.li;
    d.facts.in = d.facts.in || 'September · February';
    d.facts.la = d.facts.la || 'English';

    if (!d.min) d.min = { ielts: 6.0, budget: 8000 };
    if (!d.geo) d.geo = [10.0, 50.0];
    if (!d.code) d.code = d.id.slice(0, 3).toUpperCase();
  } else {
    d.name = document.getElementById('rf-name')?.value || d.name || '';
    d.code = (document.getElementById('rf-code')?.value || d.code || 'MULTI').trim().toUpperCase();
    d.cov = document.getElementById('rf-cov')?.value || d.cov || 'full';
    d.url = document.getElementById('rf-url')?.value || d.url || '';

    const lvStr = document.getElementById('rf-lv')?.value || '';
    d.lv = lvStr.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

    const flStr = document.getElementById('rf-fl')?.value || '';
    d.fl = flStr.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  }
}

async function saveCurrentReview(newStatus) {
  const item = state.currentReviewItem;
  if (!item) return;

  syncReviewFormData();

  if (!item.data.id) {
    showToast('Please provide a unique slug ID', 'error');
    return;
  }

  try {
    const endpoint = item.type === 'country' ? '/api/countries' : '/api/scholarships';
    const payload = {
      data: item.data,
      status: newStatus,
      featured: item.data.featured || false,
      source_url: item.sourceMetadata?.sourceUrl || '',
      source_metadata: item.sourceMetadata || {}
    };

    if (item.isNew) {
      await api(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    } else {
      await api(`${endpoint}/${item.data.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
    }

    item.status = newStatus;
    item.isNew = false;
    document.getElementById('review-status-badge').textContent = newStatus.toUpperCase().replace('_', ' ');
    document.getElementById('review-status-badge').className = 'badge ' + getStatusBadgeClass(newStatus);

    const statusLabels = {
      'draft': 'Saved as draft (hidden from public)',
      'needs_review': 'Marked as needing review',
      'published': '🎉 Approved and published LIVE on public website!',
      'archived': 'Archived (hidden from public)'
    };

    showToast(statusLabels[newStatus] || 'Saved successfully', 'success');
    loadDashboard();
    if (item.type === 'country') {
      loadCountries();
    } else {
      loadScholarships();
    }
  } catch (err) {
    showToast('Failed to save: ' + err.message, 'error');
  }
}

function startNewItem(type) {
  if (type === 'country') {
    state.currentReviewItem = {
      type: 'country',
      data: {
        id: '',
        f: 'eu',
        reg: 'eu',
        code: 'NEW',
        name: ['', '', '', ''],
        tag: ['', '', '', ''],
        tu: '€3,000–6,000/yr',
        li: '€600–900/mo',
        en: 'IELTS 6.0',
        wk: ['20 hrs/week during term', 'በሳምንት 20 ሰዓት', 'Torbanitti sa\'a 20', 'ኣብ ሰሙን 20 ሰዓት'],
        desc: ['', '', '', ''],
        facts: { tu: '€3,000–6,000/yr', li: '€600–900/mo', in: 'September', pr: '4–8 weeks', la: 'English' },
        fields: ['Computer Science', 'Business', 'Engineering'],
        unis: [],
        visa: 'Student Visa',
        steps: ['Apply for Admission', 'Receive Offer', 'Deposit Tuition', 'Book Embassy Interview'],
        work: ['', '', '', ''],
        sch: [],
        tips: [['Apply early', 'ቀድመው ያመልክቱ', 'Dafanii iyyadhaa', 'ቀልጢፍኩም ኣመልክቱ']],
        min: { ielts: 6.0, budget: 8000 },
        geo: [10.0, 50.0]
      },
      missingFields: [],
      sourceMetadata: { filename: 'Manual Country Creation' },
      status: 'draft',
      isNew: true
    };
  } else {
    state.currentReviewItem = {
      type: 'scholarship',
      data: {
        id: '',
        name: '',
        fl: ['eu'],
        code: 'SCH',
        lv: ['ma'],
        cov: 'full',
        mo: [10, 11, 12, 1],
        inc: ['tuition', 'stipend'],
        covers: ['', '', '', ''],
        win: ['', '', '', ''],
        who: [['', '', '', '']],
        note: ['', '', '', ''],
        url: ''
      },
      missingFields: [],
      sourceMetadata: { filename: 'Manual Scholarship Creation' },
      status: 'draft',
      isNew: true
    };
  }

  loadReviewScreen();
  switchTab('review-publish');
}

// ==============================================================================
// 6. COUNTRIES MANAGEMENT
// ==============================================================================

async function loadCountries() {
  try {
    const list = await api('/api/countries');
    state.countries = list;
    renderCountriesTable();
  } catch (err) {
    showToast('Failed to load countries: ' + err.message, 'error');
  }
}

function renderCountriesTable() {
  const tbody = document.getElementById('countries-table-body');
  const q = (document.getElementById('countries-search').value || '').toLowerCase();
  const status = document.getElementById('countries-filter-status').value;
  const region = document.getElementById('countries-filter-region').value;

  let list = state.countries.filter(c => {
    if (status !== 'all' && c.status !== status) return false;
    if (region !== 'all' && c.data?.reg !== region) return false;
    if (q) {
      const name = Array.isArray(c.data?.name) ? c.data.name.join(' ') : (c.data?.name || '');
      return c.id.toLowerCase().includes(q) || name.toLowerCase().includes(q);
    }
    return true;
  });

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 32px; color: var(--text-muted);">No countries found matching your criteria.</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(c => {
    const flag = FLAGS[c.data?.f] || '🌍';
    const name = Array.isArray(c.data?.name) ? c.data.name[0] : (c.data?.name || c.id);
    const reg = { eu: 'Europe', am: 'Americas', as: 'Asia', me: 'Middle East' }[c.data?.reg] || c.data?.reg || 'Global';
    const isPub = c.status === 'published';

    return `
      <tr>
        <td class="cell-flag">${flag}</td>
        <td><strong>${esc(name)}</strong></td>
        <td><code>${esc(c.id)}</code></td>
        <td><span class="badge badge-subtle">${reg}</span></td>
        <td>${esc(c.data?.tu || 'N/A')}</td>
        <td>${esc(c.data?.li || 'N/A')}</td>
        <td><span class="badge ${getStatusBadgeClass(c.status)}">${c.status.replace('_', ' ')}</span></td>
        <td>
          <div class="cell-actions">
            <button class="btn btn-sm btn-secondary" onclick="editCountry('${esc(c.id)}')">Edit</button>
            <button class="btn btn-sm ${isPub ? 'btn-outline' : 'btn-primary'}" onclick="toggleCountryStatus('${esc(c.id)}', '${isPub ? 'draft' : 'published'}')">
              ${isPub ? 'Unpublish' : 'Publish'}
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.editCountry = function(id) {
  const country = state.countries.find(c => c.id === id);
  if (!country) return;

  state.currentReviewItem = {
    type: 'country',
    data: JSON.parse(JSON.stringify(country.data)),
    original: JSON.parse(JSON.stringify(country.data)),
    missingFields: [],
    sourceMetadata: country.source_metadata || { filename: 'Database Record' },
    status: country.status,
    isNew: false
  };

  loadReviewScreen();
  switchTab('review-publish');
};

window.toggleCountryStatus = async function(id, newStatus) {
  try {
    await api(`/api/countries/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: newStatus })
    });
    showToast(`Country status set to ${newStatus}`, 'success');
    loadCountries();
    loadDashboard();
  } catch (err) {
    showToast('Failed to update status: ' + err.message, 'error');
  }
};

// ==============================================================================
// 7. SCHOLARSHIPS MANAGEMENT
// ==============================================================================

async function loadScholarships() {
  try {
    const list = await api('/api/scholarships');
    state.scholarships = list;
    renderScholarshipsTable();
  } catch (err) {
    showToast('Failed to load scholarships: ' + err.message, 'error');
  }
}

function renderScholarshipsTable() {
  const tbody = document.getElementById('scholarships-table-body');
  const q = (document.getElementById('scholarships-search').value || '').toLowerCase();
  const status = document.getElementById('scholarships-filter-status').value;
  const level = document.getElementById('scholarships-filter-level').value;
  const coverage = document.getElementById('scholarships-filter-coverage').value;

  let list = state.scholarships.filter(s => {
    if (status !== 'all' && s.status !== status) return false;
    if (coverage !== 'all' && s.data?.cov !== coverage) return false;
    if (level !== 'all' && Array.isArray(s.data?.lv) && !s.data.lv.includes(level)) return false;
    if (q) {
      const name = s.data?.name || s.id;
      return s.id.toLowerCase().includes(q) || name.toLowerCase().includes(q);
    }
    return true;
  });

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 32px; color: var(--text-muted);">No scholarships found matching your criteria.</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(s => {
    const name = s.data?.name || s.id;
    const flags = (s.data?.fl || []).map(f => FLAGS[f] || f).join(' ') || '🌐';
    const cov = s.data?.cov === 'full' ? 'Full Funding' : 'Partial Funding';
    const lvs = (s.data?.lv || []).map(l => l.toUpperCase()).join(', ');
    const win = s.data?.win?.[0] || 'Varies';
    const isPub = s.status === 'published';

    return `
      <tr>
        <td><strong>${esc(name)}</strong></td>
        <td><code>${esc(s.data?.code || s.id)}</code></td>
        <td>${flags}</td>
        <td><span class="badge ${s.data?.cov === 'full' ? 'badge-success' : 'badge-warning'}">${cov}</span></td>
        <td>${lvs}</td>
        <td>${esc(win)}</td>
        <td><span class="badge ${getStatusBadgeClass(s.status)}">${s.status.replace('_', ' ')}</span></td>
        <td>
          <div class="cell-actions">
            <button class="btn btn-sm btn-secondary" onclick="editScholarship('${esc(s.id)}')">Edit</button>
            <button class="btn btn-sm ${isPub ? 'btn-outline' : 'btn-primary'}" onclick="toggleScholarshipStatus('${esc(s.id)}', '${isPub ? 'draft' : 'published'}')">
              ${isPub ? 'Unpublish' : 'Publish'}
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.editScholarship = function(id) {
  const sch = state.scholarships.find(s => s.id === id);
  if (!sch) return;

  state.currentReviewItem = {
    type: 'scholarship',
    data: JSON.parse(JSON.stringify(sch.data)),
    original: JSON.parse(JSON.stringify(sch.data)),
    missingFields: [],
    sourceMetadata: sch.source_metadata || { filename: 'Database Record' },
    status: sch.status,
    isNew: false
  };

  loadReviewScreen();
  switchTab('review-publish');
};

window.toggleScholarshipStatus = async function(id, newStatus) {
  try {
    await api(`/api/scholarships/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: newStatus })
    });
    showToast(`Scholarship status set to ${newStatus}`, 'success');
    loadScholarships();
    loadDashboard();
  } catch (err) {
    showToast('Failed to update status: ' + err.message, 'error');
  }
};

// ==============================================================================
// 8. STUDENT LEADS
// ==============================================================================

async function loadLeads() {
  try {
    const list = await api('/api/leads');
    state.leads = list;
    if (list.some(lead => lead.scholarship) && !state.scholarships.length) {
      try {
        state.scholarships = await api('/api/scholarships');
      } catch (err) {
        console.warn('Could not load scholarship names for lead details:', err.message);
      }
    }
    renderLeadsTable();
  } catch (err) {
    showToast('Failed to load leads: ' + err.message, 'error');
  }
}

window.viewUnsyncedLeads = function() {
  const crmSelect = document.getElementById('leads-filter-crm');
  if (crmSelect) crmSelect.value = 'unsynced';
  switchTab('leads');
};

function leadMatchesSearch(lead, query) {
  if (/^\d{2}$/.test(query)) {
    return String(lead.phone || '').replace(/\D/g, '').endsWith(query);
  }
  return (lead.name && lead.name.toLowerCase().includes(query)) ||
         (lead.phone && lead.phone.toLowerCase().includes(query)) ||
         (lead.email && lead.email.toLowerCase().includes(query));
}

function renderLeadsTable() {
  const tbody = document.getElementById('leads-table-body');
  const q = (document.getElementById('leads-search').value || '').trim().toLowerCase();
  const crmFilter = document.getElementById('leads-filter-crm')?.value || 'all';
  const showDuplicates = document.getElementById('leads-show-duplicates').checked;

  const orderedLeads = [...state.leads].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const visibleLeads = [];
  const seenContacts = new Set();
  let duplicateCount = 0;
  for (const lead of orderedLeads) {
    const email = String(lead.email || '').trim().toLowerCase();
    const phone = String(lead.phone || '').replace(/\D/g, '');
    const keys = [
      ...(email ? [`email:${email}`] : []),
      ...(phone ? [`phone:${phone}`] : [])
    ];
    const isDuplicate = keys.some(key => seenContacts.has(key));
    keys.forEach(key => seenContacts.add(key));
    if (isDuplicate) duplicateCount++;
    if (showDuplicates || !isDuplicate) visibleLeads.push(lead);
  }

  let list = visibleLeads.filter(l => {
    if (crmFilter === 'unsynced' && l.crm_case_id) return false;
    if (crmFilter === 'synced' && !l.crm_case_id) return false;
    if (q) {
      return leadMatchesSearch(l, q);
    }
    return true;
  });

  const unsyncedCount = visibleLeads.filter(l => !l.crm_case_id).length;
  const summary = document.getElementById('leads-filter-summary');
  if (summary) {
    const baseSummary = showDuplicates
      ? `${orderedLeads.length} submissions`
      : `${visibleLeads.length} unique students · ${duplicateCount} repeat submissions hidden`;
    summary.textContent = (crmFilter !== 'all' || q)
      ? `${list.length} shown (${unsyncedCount} unsynced) · ${baseSummary}`
      : `${baseSummary} · ${unsyncedCount} unsynced`;
  }

  if (!list.length) {
    const emptyMsg = state.leads.length > 0
      ? 'No student leads match your current search or filter.'
      : 'No student leads recorded yet. Submissions from the website checker will appear here in real-time.';
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 32px; color: var(--text-muted);">${emptyMsg}</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(l => {
    const date = new Date(l.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const ctrys = (l.countries || []).map(f => FLAGS[f] || f).join(' ') || 'Not specified';
    const contact = l.phone || l.email || 'N/A';
    const crmChip = l.crm_case_id 
      ? `<span class="badge badge-success" style="font-family:monospace;font-size:11px;letter-spacing:.5px;">${esc(l.crm_case_id)}</span>` 
      : `<button class="btn btn-sm btn-outline" style="font-size:10px;padding:2px 6px;"
          data-lead-action="sync" data-lead-id="${esc(String(l.id))}">Sync to CRM</button>`;

    return `
      <tr>
        <td>${date}</td>
        <td><strong>${esc(l.name || 'Anonymous Student')}</strong></td>
        <td>${esc(contact)} <span class="badge badge-subtle">${esc(l.pref || 'phone')}</span></td>
        <td>${esc(l.level || 'Undergrad')} / ${esc(l.field || 'General')}</td>
        <td>${ctrys}</td>
        <td>${crmChip}</td>
        <td>${esc(l.source || 'website')}</td>
        <td>
          <div class="lead-row-actions">
            <button class="btn btn-sm btn-secondary" data-lead-action="view" data-lead-id="${esc(String(l.id))}">View</button>
            <button class="btn btn-sm btn-danger-subtle" data-lead-action="delete" data-lead-id="${esc(String(l.id))}">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// Label maps for lead fields
const LEVEL_LABELS = {
  'primary': 'Primary School', 'secondary': 'Secondary School',
  'diploma': 'Diploma / Certificate', 'ba': "Bachelor's Degree",
  'bachelors': "Bachelor's Degree", 'bachelor': "Bachelor's Degree",
  'ma': "Master's Degree", 'masters': "Master's Degree", 'master': "Master's Degree",
  'phd': 'PhD / Doctorate', 'doctorate': 'PhD / Doctorate',
  'undergrad': 'Undergraduate', 'postgrad': 'Postgraduate'
};
const FIELD_LABELS = {
  'it': 'Computer Science / IT', 'cs': 'Computer Science / IT',
  'med': 'Medicine', 'medicine': 'Medicine',
  'eng': 'Engineering', 'engineering': 'Engineering',
  'biz': 'Business', 'business': 'Business / Management',
  'law': 'Law', 'edu': 'Education', 'arts': 'Arts & Humanities',
  'science': 'Natural Sciences', 'social': 'Social Sciences'
};
const INTAKE_LABELS = {
  'soon': 'Within 6 months', 'asap': 'As soon as possible',
  '6months': 'Within 6 months', '1year': 'Within 1 year',
  '2years': 'Within 2 years', 'flexible': 'Flexible / Not sure'
};
const LANG_LABELS = { 'en': 'English', 'am': 'Amharic', 'om': 'Afaan Oromo', 'ti': 'Tigrinya' };
const COUNTRY_DISPLAY = {
  'usa': 'United States', 'uk': 'United Kingdom', 'canada': 'Canada',
  'germany': 'Germany', 'france': 'France', 'australia': 'Australia',
  'netherlands': 'Netherlands', 'sweden': 'Sweden', 'norway': 'Norway',
  'finland': 'Finland', 'denmark': 'Denmark', 'switzerland': 'Switzerland',
  'austria': 'Austria', 'italy': 'Italy', 'spain': 'Spain',
  'china': 'China', 'japan': 'Japan', 'turkey': 'Turkey',
  'hungary': 'Hungary', 'poland': 'Poland', 'czechia': 'Czechia',
  'ireland': 'Ireland', 'newzealand': 'New Zealand'
};

function labelVal(val, map) {
  if (!val) return '—';
  const k = String(val).toLowerCase().replace(/[s_-]+/g, '');
  return map[k] || (String(val).charAt(0).toUpperCase() + String(val).slice(1));
}

const LEAD_ANSWER_QUESTIONS = {
  fname: 'What is your first name?',
  name: 'What is your full name?',
  age: 'How old are you?',
  level: 'What is the highest level you have reached?',
  graduationDate: 'When did you graduate, or when do you expect to graduate?',
  exam: 'What was your Grade 12 national exam result?',
  gpa: 'What is your GPA (out of 4.0)?',
  field: 'What is your field of study?',
  fields: 'What would you like to study? Choose up to 2 subjects.',
  prog: 'Do you have a specific program or university in mind? (optional)',
  want: 'Which degree do you want to study next?',
  goal: 'What are your plans after your studies?',
  sure: 'How sure are you about your subject?',
  prio: 'What is most important to you? Choose up to 3.',
  lang: 'Are you willing to learn a new language, such as Chinese or German?',
  ctry: 'Where would you like to go?',
  intake: 'Which intake are you planning to pursue?',
  test: 'Have you taken an English test?',
  tests: 'Have you taken an English test? Choose all the tests you have taken.',
  score: 'What was your English test score?',
  fund: 'Who will pay for your studies?',
  funds: 'How will you pay for your studies? Choose all that apply.',
  budget: 'How much can you spend per year on tuition and living costs together?',
  exp: 'How many years of work experience do you have?',
  ref: 'Have you ever been refused a visa to any country?',
  pass: 'Do you have a passport?',
  docs: 'Which documents do you already have?',
  scholarship: 'Which scholarship are you interested in?',
  result: 'Assessment result',
  language: 'Assessment language',
  contact: 'How would you like us to contact you?',
  pref: 'How should we contact you?',
  dial: 'What is your phone country code?',
  phone: 'What phone number should we use?',
  email: 'What is your email address?',
  city: 'Which city do you live in?',
  'planned intake': 'Which intake are you planning to pursue?',
  graduation: 'When did you graduate, or when do you expect to graduate?',
  'graduation date': 'When did you graduate, or when do you expect to graduate?',
  consent: 'Do you agree that we may contact you about your study plans?'
};

const SUMMARY_QUESTION_KEYS = {
  name: 'name',
  email: 'email',
  phone: 'phone',
  city: 'city',
  'contact me by': 'pref',
  education: 'level',
  'grade 12 exam': 'exam',
  field: 'field',
  wants: 'want',
  start: 'intake',
  'planned intake': 'intake',
  graduation: 'graduationDate',
  'graduation date': 'graduationDate',
  countries: 'ctry',
  english: 'test',
  funding: 'fund',
  passport: 'pass',
  documents: 'docs',
  scholarship: 'scholarship',
  result: 'result',
  language: 'language'
};

const LEAD_ANSWER_VALUES = {
  level: { g12now: 'Finishing Grade 12', g12: 'Completed Grade 12', dip: 'Diploma', ba: "Bachelor's degree", ma: "Master's degree" },
  exam: { na: 'Not released yet', lt50: 'Below 50%', '50': '50–59%', '60': '60–74%', '75': '75% or above' },
  gpa: { lt25: 'Below 2.5', '25': '2.5–2.99', '30': '3.0–3.49', '35': '3.5 or above' },
  want: { ba: "Bachelor's degree", ma: "Master's degree", phd: 'PhD' },
  field: { eng: 'Engineering (civil, mechanical, electrical)', it: 'Computer science and software', health: 'Health and medicine', bus: 'Business and management', sci: 'Natural sciences', soc: 'Social sciences and development', agri: 'Agriculture and food science', art: 'Arts and design', other: 'Other or not sure yet' },
  fields: {
    med: 'Medicine and surgery', nurse: 'Nursing and midwifery', pharm: 'Pharmacy', pubh: 'Public health',
    eng: 'Engineering (civil, mechanical, electrical)', it: 'Computer science and software', data: 'Data science and AI',
    bus: 'Business and management', econ: 'Economics and finance', acc: 'Accounting', law: 'Law',
    ir: 'Political science and international relations', soc: 'Social sciences and development', psy: 'Psychology',
    edu: 'Education and teaching', sci: 'Natural sciences (biology, chemistry, physics)', math: 'Mathematics and statistics',
    agri: 'Agriculture and food science', env: 'Environment and climate', vet: 'Veterinary medicine',
    arch: 'Architecture and urban planning', art: 'Arts and design', media: 'Media, journalism and communication',
    hum: 'Languages and humanities', tour: 'Hospitality and tourism', avi: 'Aviation', other: 'Other or not sure yet'
  },
  goal: { work: 'Build a career abroad', home: 'Return to Ethiopia with a strong degree', research: 'Research or a university career', biz: 'Start or grow a business', ns: 'Not sure yet' },
  sure: { sure: 'I am sure about my subject', few: 'I am choosing between a few subjects', help: 'I would like advice on what to study' },
  lang: { yes: 'Yes, happily', free: 'Only if a language year is included', no: 'English only, please' },
  prio: { sch: 'A full scholarship', low: 'Low cost', work: 'Working while I study', stay: 'Staying to work after I graduate', top: 'A top-ranked university', eng: 'Classes taught in English', close: 'Close to Ethiopia', safe: 'A safe and welcoming country', comm: 'An Ethiopian community there', biz: 'Start a business after I graduate' },
  intake: { s6: 'In the next 6 months', s12: 'In 6 to 12 months', s24: 'In 1 to 2 years', ns: 'Not sure yet', soon: 'Within the next 12 months', later: 'In 1–2 years', asap: 'Within the next 6 months', '6months': 'Within 6 months', '1year': 'Within 1 year', '2years': 'Within 2 years', flexible: 'Flexible / not sure' },
  test: { none: 'Not yet', ielts: 'IELTS', det: 'Duolingo English Test', toefl: 'TOEFL' },
  tests: { none: 'Not yet', ielts: 'IELTS', det: 'Duolingo', toefl: 'TOEFL' },
  sc_ielts: { '5': 'Below 5.5', '5.5': '5.5', '6': '6.0', '6.5': '6.5', '7': '7.0 or above' },
  sc_det: { '5': 'Below 95', '5.5': '95–100', '6': '105–110', '6.5': '115–120', '7': '125 or above' },
  sc_toefl: { '5': 'Below 60', '6': '60–78', '6.5': '79–93', '7': '94 or above' },
  fund: { self: 'Family or self-funded', sch: 'Scholarship only', both: 'Both scholarship and family funding', spon: 'A relative or sponsor abroad', sav6: 'Family savings in the bank for 6+ months', savnew: 'Family savings deposited recently' },
  funds: { sav6: 'Family savings in the bank for 6+ months', savnew: 'Family savings deposited recently', spon: 'A sponsor abroad (relative or employer)', sch: 'I need a full scholarship' },
  budget: { b2: 'Under $2,000', b4: '$2,000 to $4,000', b7: '$4,000 to $7,000', b12: '$7,000 to $12,000', b20: '$12,000 to $20,000', b99: 'Over $20,000', '8': 'Under $8,000', '15': '$8,000–15,000', '30': '$15,000–30,000', '99': 'Over $30,000' },
  pass: { yes: 'Yes, I have a valid passport', proc: 'Passport is in process', no: 'Not yet' },
  pref: { wa: 'WhatsApp', tg: 'Telegram', call: 'Phone call', mail: 'Email', email: 'Email' },
  contact: { wa: 'WhatsApp', tg: 'Telegram', call: 'Phone call', mail: 'Email', email: 'Email' },
  docs: { g12: 'Grade 12 certificate', deg: 'Degree or diploma certificate', tr: 'Official transcripts', auth: 'Documents authenticated by MOFA', rec: 'Recommendation letters', cv: 'CV', exp: 'Work experience letter', eng: 'English test result', none: 'None yet' }
};

function formatLeadAnswer(value, key) {
  if (Array.isArray(value)) return value.map(item => formatLeadAnswer(item, key)).join(', ');
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .map(([childKey, item]) => `${childKey.replace(/[_-]/g, ' ')}: ${formatLeadAnswer(item, childKey)}`)
      .join('; ');
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const raw = String(value);
  const normalized = raw.toLowerCase();
  if (key === 'intake' || key === 'graduationDate') {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, 1)
      .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  return LEAD_ANSWER_VALUES[key]?.[normalized] ||
    (key === 'ctry' ? COUNTRY_DISPLAY[normalized] : '') ||
    raw;
}

function formatLeadAnswerCell(key, value) {
  if (!/document/i.test(key)) return esc(formatLeadAnswer(value, key));

  const documents = (Array.isArray(value) ? value : String(value).split(/[,;·\n]+/))
    .map(item => formatLeadAnswer(item, 'docs').trim())
    .filter(Boolean);
  if (!documents.length) return '—';

  return `<div style="display:flex;flex-wrap:wrap;gap:6px;">${documents.map(document =>
    `<span class="badge badge-subtle" style="white-space:normal;overflow-wrap:anywhere;">${esc(document)}</span>`
  ).join('')}</div>`;
}

function parseAssessmentSummary(summary) {
  if (!summary) return [];

  const labelPattern = /\b(Contact me by|Grade 12 exam|Planned intake|Graduation date|Graduation|Name|Email|Phone|City|Education|Field|Wants|Start|Countries|English|Funding|Passport|Documents|Scholarship|Result|Language):\s*/gi;
  const matches = [...summary.matchAll(labelPattern)];
  if (!matches.length) return [['Assessment', summary.trim()]];

  const rows = [];
  const intro = summary.slice(0, matches[0].index).trim();
  if (intro && !/^Hi\s+Yimaru Consulting\b/i.test(intro)) {
    rows.push(['Assessment', intro]);
  }

  matches.forEach((match, index) => {
    const valueStart = match.index + match[0].length;
    const valueEnd = index + 1 < matches.length ? matches[index + 1].index : summary.length;
    const value = summary.slice(valueStart, valueEnd).replace(/^\s*[·•]\s*|\s*[·•]\s*$/g, '').trim();
    if (value) rows.push([SUMMARY_QUESTION_KEYS[match[1].toLowerCase()] || match[1], value]);
  });

  return rows;
}

function leadAnswerQuestion(key) {
  const scoreTest = key.match(/^sc_(ielts|det|toefl)$/);
  if (scoreTest) return `What was your ${scoreTest[1] === 'det' ? 'Duolingo' : scoreTest[1].toUpperCase()} score?`;
  return LEAD_ANSWER_QUESTIONS[key] || `What is your ${key.replace(/[_-]/g, ' ')}?`;
}

function renderLeadAnswerCard(question, key, value) {
  return `<div class="lead-answer-card">
    <div class="lead-answer-question">${esc(question)}</div>
    <div class="lead-answer-value">${formatLeadAnswerCell(key, value)}</div>
  </div>`;
}

window.viewLeadDetails = function(leadId) {
  const lead = state.leads.find(l => l.id === leadId);
  if (!lead) return;

  const modal = document.getElementById('lead-modal');
  const content = document.getElementById('lead-modal-content');

  const countryTags = (lead.countries || [])
    .map(c => {
      const display = COUNTRY_DISPLAY[c.toLowerCase()] || (c.charAt(0).toUpperCase() + c.slice(1));
      return `<span style="display:inline-block;background:var(--bg-muted);border:1px solid var(--border);padding:3px 10px;border-radius:20px;font-size:12px;margin:2px;">${esc(display)}</span>`;
    }).join('') || '<span style="color:var(--text-muted);">—</span>';

  const prefColor = (lead.pref === 'email') ? '#3B82F6' : '#9A288D';

  const answers = lead.answers || {};
  const answerKeys = new Set(Object.keys(answers));
  const answerEntries = Object.entries(answers).filter(([, value]) =>
    value !== null && value !== undefined && value !== ''
  ).filter(([key]) =>
    !['schToo', 'result', 'language', 'countries', 'scholarship'].includes(key) &&
    !(key === 'field' && answerKeys.has('fields')) &&
    !(key === 'fund' && answerKeys.has('funds')) &&
    !(key === 'test' && answerKeys.has('tests')) &&
    !(key === 'score' && ['sc_ielts', 'sc_det', 'sc_toefl'].some(scoreKey => answerKeys.has(scoreKey)))
  );
  const summaryRows = parseAssessmentSummary(lead.summary || '');
  const selectedScholarship = state.scholarships.find(s => s.id === lead.scholarship);
  const scholarshipName = selectedScholarship?.data?.name || lead.scholarship;
  const assessmentResults = Array.isArray(lead.result) ? lead.result : [];
  const questionnaireItems = answerEntries.length
    ? answerEntries.map(([key, value]) => [leadAnswerQuestion(key), key, value])
    : summaryRows.map(([key, value]) => [leadAnswerQuestion(key), key, value]);

  content.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:20px;">

      <!-- Contact Card -->
      <div style="background:var(--bg-muted);padding:18px 20px;border-radius:var(--radius-md);border-left:4px solid #9A288D;">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:14px;gap:12px;">
          <div>
            <h4 style="margin:0 0 4px 0;font-size:17px;">${esc(lead.name || 'Anonymous Student')}</h4>
            <div style="display:flex;align-items:center;gap:6px;">
              ${lead.crm_case_id 
                ? `<span class="badge badge-success" style="font-family:monospace;font-size:11px;">CRM Lead: ${esc(lead.crm_case_id)}</span>`
                : `<span class="badge badge-subtle" style="font-size:11px;">Not in CRM</span>`}
              <button class="btn btn-sm btn-outline" style="font-size:11px;padding:2px 8px;" onclick="syncLeadToCrm('${esc(lead.id)}')">
                ${lead.crm_case_id ? 'Re-sync to CRM' : 'Sync to Yimaru CRM'}
              </button>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <span style="background:${prefColor};color:#fff;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;">${esc(lead.pref || 'phone')}</span>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:3px;">Phone</div>
            <div style="font-weight:600;">${esc(lead.phone || '—')}</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:3px;">Email</div>
            <div style="font-weight:600;">${lead.email ? `<a href="mailto:${esc(lead.email)}" style="color:#9A288D;">${esc(lead.email)}</a>` : '—'}</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:3px;">City</div>
            <div style="font-weight:600;">${esc(lead.city || '—')}</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:3px;">Submitted</div>
            <div style="font-size:12px;color:var(--text-muted);">${new Date(lead.created_at).toLocaleString()}</div>
          </div>
        </div>
      </div>

      <!-- Academic Profile -->
      <div>
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text-muted);margin-bottom:10px;">Academic Profile &amp; Goals</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <div style="background:var(--bg-muted);padding:11px 14px;border-radius:var(--radius-md);">
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">Education Level</div>
            <div style="font-weight:600;font-size:13px;">${esc(labelVal(lead.level, LEVEL_LABELS))}</div>
          </div>
          <div style="background:var(--bg-muted);padding:11px 14px;border-radius:var(--radius-md);">
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">Desired Field</div>
            <div style="font-weight:600;font-size:13px;">${esc(labelVal(lead.field, FIELD_LABELS))}</div>
          </div>
          <div style="background:var(--bg-muted);padding:11px 14px;border-radius:var(--radius-md);">
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">Target Intake</div>
            <div style="font-weight:600;font-size:13px;">${esc(formatLeadAnswer(lead.intake || '', 'intake') || labelVal(lead.intake, INTAKE_LABELS))}</div>
          </div>
          <div style="background:var(--bg-muted);padding:11px 14px;border-radius:var(--radius-md);">
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">UI Language</div>
            <div style="font-weight:600;font-size:13px;">${esc(labelVal(lead.language, LANG_LABELS))}</div>
          </div>
        </div>
        <div style="background:var(--bg-muted);padding:12px 14px;border-radius:var(--radius-md);">
          <div style="font-size:11px;color:var(--text-muted);margin-bottom:6px;">Target Countries</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">${countryTags}</div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;">
          <div style="background:var(--bg-muted);padding:11px 14px;border-radius:var(--radius-md);">
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">Selected school / scholarship</div>
            <div style="font-weight:600;font-size:13px;">${esc(scholarshipName || 'Not specified')}</div>
          </div>
          <div style="background:var(--bg-muted);padding:11px 14px;border-radius:var(--radius-md);">
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">Assessment results</div>
            <div style="font-weight:600;font-size:13px;">${assessmentResults.length
              ? esc(assessmentResults.map(result => {
                const country = COUNTRY_DISPLAY[String(result.country || '').toLowerCase()] || result.country || '';
                return [country, result.level, result.score !== undefined ? `score ${result.score}` : ''].filter(Boolean).join(' · ');
              }).join('; '))
              : 'Not available'}</div>
          </div>
        </div>
      </div>

      ${questionnaireItems.length > 0 ? `
        <div>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text-muted);margin-bottom:10px;">Student Questionnaire</div>
          <div class="lead-answer-grid">
            ${questionnaireItems.map(([question, key, value]) => renderLeadAnswerCard(question, key, value)).join('')}
          </div>
        </div>
      ` : ''}

    </div>
  `;

  modal.style.display = 'flex';
};

window.syncLeadToCrm = async function(leadId) {
  try {
    showToast('Syncing lead to Yimaru CRM...', 'info');
    const res = await api(`/api/leads/${encodeURIComponent(leadId)}/sync-crm`, {
      method: 'POST'
    });
    showToast(res.updated
      ? `✓ Updated existing Yimaru CRM lead: ${res.caseId}`
      : res.reused
      ? `✓ Already linked to Yimaru CRM: ${res.caseId}`
      : `✓ Added to Yimaru CRM Leads: ${res.caseId}`, 'success');

    // Update in-memory state
    const lead = state.leads.find(l => l.id === leadId);
    if (lead) {
      lead.crm_case_id = res.caseId;
    }
    renderLeadsTable();

    // If modal is open for this lead, update modal
    const modal = document.getElementById('lead-modal');
    if (modal && modal.style.display === 'flex') {
      viewLeadDetails(leadId);
    }
  } catch (err) {
    showToast(`Failed to sync to Yimaru CRM: ${err.message}`, 'error');
  }
};

window.deleteLead = async function(leadId) {
  const lead = state.leads.find(l => String(l.id) === String(leadId));
  if (!lead || !window.confirm(`Delete the student submission for ${lead.name || lead.email || lead.phone || 'this student'}? This cannot be undone.`)) {
    return;
  }

  try {
    await api(`/api/leads/${encodeURIComponent(leadId)}`, { method: 'DELETE' });
    state.leads = state.leads.filter(l => String(l.id) !== String(leadId));
    const modal = document.getElementById('lead-modal');
    if (modal && modal.style.display === 'flex') modal.style.display = 'none';
    renderLeadsTable();
    showToast('Student submission deleted', 'success');
  } catch (err) {
    showToast('Failed to delete student submission: ' + err.message, 'error');
  }
};

// ==============================================================================
// 9. UTILITIES
// ==============================================================================

function getStatusBadgeClass(status) {
  switch (status) {
    case 'published': return 'badge-success';
    case 'draft': return 'badge-subtle';
    case 'needs_review': return 'badge-warning';
    case 'archived': return 'badge-danger';
    default: return 'badge-subtle';
  }
}

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span>${type === 'success' ? '✓' : (type === 'error' ? '⚠️' : 'ℹ️')}</span>
    <span>${esc(message)}</span>
  `;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    toast.style.transition = 'all 0.2s ease-out';
    setTimeout(() => toast.remove(), 200);
  }, 4000);
}

// ==============================================================================
// 10. AI CHAT ASSISTANT
// ==============================================================================

async function loadAssistantData() {
  try {
    const [logsRes, notesRes] = await Promise.all([
      api('/api/chat/logs?limit=200'),
      api('/api/ai/notes')
    ]);

    state.chatLogs = logsRes.logs || [];
    state.aiNotes = notesRes.notes || [];

    // Update KPI counters
    const totalLogs = state.chatLogs.length;
    const handoffLogs = state.chatLogs.filter(l => l.handoff).length;
    const flaggedLogs = state.chatLogs.filter(l => l.flagged && !l.reviewed).length;
    const activeNotes = state.aiNotes.filter(n => n.active).length;

    const totalEl = document.getElementById('asst-stat-total');
    if (totalEl) totalEl.textContent = totalLogs;

    const handoffEl = document.getElementById('asst-stat-handoff');
    if (handoffEl) handoffEl.textContent = handoffLogs;

    const flaggedEl = document.getElementById('asst-stat-flagged');
    if (flaggedEl) flaggedEl.textContent = flaggedLogs;

    const flaggedSub = document.getElementById('asst-stat-flagged-sub');
    if (flaggedSub) {
      flaggedSub.textContent = flaggedLogs > 0 ? `${flaggedLogs} needs review` : 'All answers verified';
      flaggedSub.className = flaggedLogs > 0 ? 'text-warning' : 'text-success';
    }

    const notesEl = document.getElementById('asst-stat-notes');
    if (notesEl) notesEl.textContent = `${activeNotes} / ${state.aiNotes.length}`;

    // Language breakdown text
    const langCounts = {};
    state.chatLogs.forEach(l => {
      langCounts[l.lang] = (langCounts[l.lang] || 0) + 1;
    });
    const langTxt = Object.entries(langCounts).map(([k, v]) => `${k.toUpperCase()}: ${v}`).join(' · ');
    const langEl = document.getElementById('asst-stat-langs');
    if (langEl) langEl.textContent = langTxt || 'All languages';

    renderChatLogsTable();
    renderAiNotesTable();
  } catch (err) {
    showToast('Failed to load AI assistant data: ' + err.message, 'error');
  }
}

function switchAsstSubtab(subtabId) {
  state.asstSubtab = subtabId;
  document.querySelectorAll('.subtab-btn[data-asst-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.asstTab === subtabId);
  });
  document.querySelectorAll('.asst-subtab-content').forEach(pane => {
    pane.style.display = 'none';
  });
  const targetPane = document.getElementById('asst-subtab-' + subtabId);
  if (targetPane) targetPane.style.display = 'block';

  if (subtabId === 'reads') {
    loadKnowledgePreview();
  }
}

window.showFeedAiTab = function() {
  switchAsstSubtab('feed');
};

window.resetFeedAiForm = function() {
  const form = document.getElementById('feed-ai-form');
  if (form) form.reset();
};

function renderChatLogsTable() {
  const tbody = document.getElementById('chat-logs-tbody');
  if (!tbody) return;

  const langFilter = document.getElementById('asst-lang-filter')?.value || 'all';
  const flaggedOnly = Boolean(document.getElementById('asst-flagged-filter')?.checked);

  let logs = [...state.chatLogs];
  if (langFilter !== 'all') {
    logs = logs.filter(l => l.lang === langFilter);
  }
  if (flaggedOnly) {
    logs = logs.filter(l => l.flagged);
  }

  if (logs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-20 text-muted">No student conversations found matching filter criteria.</td></tr>`;
    return;
  }

  tbody.innerHTML = logs.map(l => {
    const dateStr = new Date(l.created_at).toLocaleString();
    const isHandoff = l.handoff ? `<span class="badge" style="background:#e0f2fe; color:#0369a1; font-size:11px; margin-left:4px;">Telegram</span>` : '';
    const statusBadge = l.status === 'ok'
      ? `<span class="badge badge-published">OK</span>`
      : (l.status === 'busy' ? `<span class="badge badge-draft">Busy</span>` : `<span class="badge badge-archived">Error</span>`);

    const flagBadge = l.flagged ? `<span class="badge" style="background:#fee2e2; color:#b91c1c; font-size:11px; margin-right:4px;">Flagged</span>` : '';

    return `
      <tr>
        <td>
          <div style="font-weight:600; font-size:12px;">${esc(dateStr)}</div>
          <div style="font-size:11px; color:#64748b;">${esc(l.session)}</div>
        </td>
        <td><span class="badge" style="text-transform:uppercase; font-size:11px;">${esc(l.lang)}</span></td>
        <td>
          <div style="max-width:240px; font-weight:500; font-size:13px; line-height:1.4;">${esc(l.question)}</div>
        </td>
        <td>
          <div style="max-width:320px; font-size:12px; color:#334155; line-height:1.4; max-height:80px; overflow-y:auto;">${esc(l.answer)}</div>
        </td>
        <td>
          <div>${statusBadge}${isHandoff}</div>
          <div style="margin-top:4px;">${flagBadge}</div>
        </td>
        <td style="text-align:right;">
          <button class="btn btn-secondary" style="padding:4px 8px; font-size:12px; margin-bottom:4px;"
            data-chat-action="flag" data-chat-id="${esc(String(l.id))}" data-flagged="${Boolean(l.flagged)}">
            ${l.flagged ? 'Unflag' : 'Flag'}
          </button>
          ${!l.reviewed ? `
            <button class="btn btn-secondary" style="padding:4px 8px; font-size:12px;"
              data-chat-action="review" data-chat-id="${esc(String(l.id))}">
              Review
            </button>
          ` : '<span class="text-success" style="font-size:11px;">Reviewed</span>'}
        </td>
      </tr>
    `;
  }).join('');
}

window.toggleFlagChatLog = async function(id, currentFlagged) {
  try {
    const res = await api(`/api/chat/logs/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ flagged: !currentFlagged })
    });
    const idx = state.chatLogs.findIndex(l => String(l.id) === String(id));
    if (idx !== -1) state.chatLogs[idx] = res.log;
    showToast(!currentFlagged ? 'Chat reply marked as flagged' : 'Chat reply unflagged', 'info');
    renderChatLogsTable();
  } catch (err) {
    showToast('Failed to update chat log: ' + err.message, 'error');
  }
};

window.markReviewedChatLog = async function(id) {
  try {
    const res = await api(`/api/chat/logs/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ reviewed: true })
    });
    const idx = state.chatLogs.findIndex(l => String(l.id) === String(id));
    if (idx !== -1) state.chatLogs[idx] = res.log;
    showToast('Marked as reviewed', 'success');
    renderChatLogsTable();
  } catch (err) {
    showToast('Failed to update chat log: ' + err.message, 'error');
  }
};

function renderAiNotesTable() {
  const tbody = document.getElementById('ai-notes-tbody');
  if (!tbody) return;

  if (state.aiNotes.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center py-20 text-muted">No knowledge notes found. Click '+ Add Note' to create one.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.aiNotes.map(n => {
    return `
      <tr>
        <td><strong>${esc(n.title)}</strong></td>
        <td>
          <div style="max-width:340px; font-size:12px; color:#475569; max-height:60px; overflow-y:auto; line-height:1.4;">
            ${esc(n.body)}
          </div>
        </td>
        <td><span style="font-size:12px; color:#64748b;">${esc(n.source || 'Advisor')}</span></td>
        <td>
          <label style="display:inline-flex; align-items:center; cursor:pointer;">
            <input type="checkbox" ${n.active ? 'checked' : ''} onchange="toggleAiNoteActive(${n.id}, this.checked)">
            <span style="font-size:12px; margin-left:6px; font-weight:600; color:${n.active ? '#15803d' : '#94a3b8'};">
              ${n.active ? 'Active' : 'Off'}
            </span>
          </label>
        </td>
        <td style="text-align:right;">
          <button class="btn btn-secondary" style="padding:4px 8px; font-size:12px; color:#dc2626;" onclick="deleteAiNote(${n.id})">
            Delete
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

window.toggleAiNoteActive = async function(id, active) {
  try {
    const res = await api(`/api/ai/notes/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ active })
    });
    const idx = state.aiNotes.findIndex(n => n.id === id);
    if (idx !== -1) state.aiNotes[idx] = res.note;
    showToast(active ? 'Note activated (absorbed by AI)' : 'Note deactivated', 'success');
    renderAiNotesTable();
  } catch (err) {
    showToast('Failed to toggle note: ' + err.message, 'error');
  }
};

window.deleteAiNote = async function(id) {
  if (!confirm('Are you sure you want to delete this knowledge note?')) return;
  try {
    await api(`/api/ai/notes/${id}`, { method: 'DELETE' });
    state.aiNotes = state.aiNotes.filter(n => n.id !== id);
    showToast('Knowledge note deleted', 'info');
    renderAiNotesTable();
  } catch (err) {
    showToast('Failed to delete note: ' + err.message, 'error');
  }
};

window.loadKnowledgePreview = async function() {
  const previewEl = document.getElementById('asst-knowledge-preview');
  if (!previewEl) return;
  previewEl.textContent = 'Fetching compiled live knowledge...';

  try {
    const res = await api('/api/chat/knowledge-preview');
    previewEl.textContent = res.knowledge || 'No knowledge text assembled.';
  } catch (err) {
    previewEl.textContent = 'Failed to load preview: ' + err.message;
  }
};

