/**
 * Edge-compatible Yimaru CRM sync using Web fetch() -> Firestore REST API.
 */

let cachedToken = null;
let tokenExpiresAt = 0;

function getCrmConfig(env = {}) {
  return {
    apiKey: env.VITE_FIREBASE_API_KEY || env.CRM_FIREBASE_API_KEY || 'AIzaSyCCegjxUhxz8n-ahDmDmmMiM9mNDZTdd7Y',
    projectId: env.VITE_FIREBASE_PROJECT_ID || env.CRM_FIREBASE_PROJECT_ID || 'yimaru-crm',
    authEmail: env.CRM_SYNC_EMAIL || 'website-integration@yimaru.academy',
    authPassword: env.CRM_SYNC_PASSWORD || 'YimaruIntegration2026!'
  };
}

function formatWebsiteIntake(value) {
  const intake = String(value || '');
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(intake);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, 1)
      .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  return ({
    soon: 'Within 6 months',
    s6: 'In the next 6 months',
    s12: 'In 6 to 12 months',
    s24: 'In 1 to 2 years',
    ns: 'Not sure yet'
  })[intake.toLowerCase()] || intake;
}

const CRM_COUNTRIES_MAP = {
  'germany': 'Germany', 'de': 'Germany',
  'italy': 'Italy', 'it': 'Italy',
  'hungary': 'Hungary', 'hu': 'Hungary',
  'austria': 'Austria', 'at': 'Austria',
  'cyprus': 'Cyprus', 'cy': 'Cyprus',
  'poland': 'Poland', 'pl': 'Poland',
  'czechia': 'Czech Republic', 'czech republic': 'Czech Republic', 'cz': 'Czech Republic',
  'france': 'France', 'fr': 'France',
  'netherlands': 'Netherlands', 'nl': 'Netherlands',
  'belgium': 'Belgium', 'be': 'Belgium',
  'sweden': 'Sweden', 'se': 'Sweden',
  'finland': 'Finland', 'fi': 'Finland',
  'ireland': 'Ireland', 'ie': 'Ireland',
  'uk': 'United Kingdom', 'united kingdom': 'United Kingdom', 'england': 'United Kingdom', 'gb': 'United Kingdom',
  'usa': 'USA', 'us': 'USA', 'united states': 'USA', 'united states of america': 'USA',
  'canada': 'Canada', 'ca': 'Canada',
  'australia': 'Australia', 'au': 'Australia',
  'new zealand': 'New Zealand', 'nz': 'New Zealand',
  'china': 'China', 'cn': 'China',
  'india': 'India', 'in': 'India',
  'turkey': 'Turkey', 'tr': 'Turkey', 'türkiye': 'Turkey',
  'dubai': 'Dubai (UAE)', 'uae': 'Dubai (UAE)',
  'russia': 'Russia', 'ru': 'Russia',
  'south korea': 'South Korea', 'korea': 'South Korea', 'kr': 'South Korea',
  'japan': 'Japan', 'jp': 'Japan',
  'rwanda': 'Rwanda'
};

function normalizeCountry(raw) {
  if (!raw) return '';
  const clean = String(raw).trim().toLowerCase();
  return CRM_COUNTRIES_MAP[clean] || (raw.charAt(0).toUpperCase() + raw.slice(1));
}

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreDoc(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = toFirestoreValue(v);
  }
  return { fields };
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const raw = await res.text();
  let data = {};
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = {};
    }
  }
  return { status: res.status, data, raw };
}

async function getAuthToken(cfg) {
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt - 60000) {
    return cachedToken;
  }

  const res = await fetchJson(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: cfg.authEmail,
        password: cfg.authPassword,
        returnSecureToken: true
      })
    }
  );

  if (res.status !== 200 || !res.data.idToken) {
    throw new Error(`Firebase auth failed (${res.status}): ${res.data?.error?.message || res.raw}`);
  }

  cachedToken = res.data.idToken;
  const expiresIn = parseInt(res.data.expiresIn || '3600', 10);
  tokenExpiresAt = now + expiresIn * 1000;
  return cachedToken;
}

async function getNextLeadCode(cfg, token) {
  const prefix = 'L-';
  let maxNum = 0;

  try {
    const res = await fetchJson(
      `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/leads?pageSize=1000`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (res.status === 200 && Array.isArray(res.data.documents)) {
      res.data.documents.forEach((doc) => {
        const code = doc.fields?.code?.stringValue || '';
        if (code.startsWith(prefix)) {
          const numStr = code.slice(prefix.length).replace(/[^0-9]/g, '');
          const n = parseInt(numStr, 10);
          if (!isNaN(n) && n > maxNum) maxNum = n;
        }
      });
    }
  } catch (err) {
    console.warn('[CRM-SYNC] Could not fetch existing lead codes, defaulting:', err.message);
  }

  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

async function findCrmLeadByCode(cfg, token, leadCode) {
  let pageToken = '';
  do {
    const query = new URLSearchParams({ pageSize: '1000' });
    if (pageToken) query.set('pageToken', pageToken);
    const response = await fetchJson(
      `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/leads?${query}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (response.status !== 200) {
      throw new Error(`Firestore lookup failed (${response.status}): ${response.data?.error?.message || response.raw}`);
    }

    const match = (response.data.documents || []).find(document =>
      document.fields?.code?.stringValue === leadCode
    );
    if (match) return match;
    pageToken = response.data.nextPageToken || '';
  } while (pageToken);

  return null;
}

export function mapLeadToCrmLead(lead, leadCode, docId) {
  const now = new Date().toISOString();
  const answers = lead.answers || {};

  const rawCountries = Array.isArray(lead.countries) ? lead.countries : (lead.countries ? [lead.countries] : []);
  const targetCountries = rawCountries.map(normalizeCountry).filter(Boolean);
  const primaryCountry = targetCountries[0] || (lead.result && lead.result[0] ? normalizeCountry(String(lead.result[0].country || lead.result[0]).split(' ')[0]) : '');

  const intake = formatWebsiteIntake(lead.intake || answers.intake);

  let education = lead.level || answers.education || '';
  if (education === 'g12now' || education === 'g12') education = 'Highschool';
  if (education === 'ba' || education === 'bachelor') education = "Bachelor's Degree";
  if (education === 'ma' || education === 'masters') education = "Master's Degree";

  let goal = lead.want || '';
  if (goal === 'ba') goal = 'Bachelor';
  else if (goal === 'ma') goal = 'Masters';
  else if (goal === 'phd') goal = 'PhD';

  const noteLines = [
    'Lead from Yimaru Website',
    lead.email ? `Email: ${lead.email}` : '',
    lead.pref ? `Preferred contact: ${lead.pref}` : '',
    lead.city ? `City: ${lead.city}` : '',
    (lead.field || answers.field) ? `Field: ${lead.field || answers.field}` : '',
    targetCountries.length ? `Countries: ${targetCountries.join(', ')}` : '',
    lead.scholarship ? `Scholarship: ${lead.scholarship}` : '',
    answers.gpa ? `GPA: ${answers.gpa}` : '',
    (answers.english || answers.test) ? `English: ${answers.english || answers.test} ${answers.score || ''}`.trim() : '',
    lead.summary ? `\nAssessment Summary:\n${lead.summary}` : ''
  ].filter(Boolean).join('\n');

  return {
    id: docId,
    code: leadCode,
    name: (lead.name || 'Anonymous Student').trim(),
    phone: lead.phone || '',
    telegram: lead.pref === 'tg' ? (lead.phone || '') : '',
    source: 'Website',
    interestCountry: primaryCountry,
    interestPackage: '',
    intake,
    education,
    goal,
    notes: noteLines,
    status: 'open',
    calls: [],
    callAttempts: 0,
    nextCallAt: '',
    closeReason: '',
    convertedCaseId: '',
    createdAt: now,
    updatedAt: now
  };
}

async function updateExistingCrmLead(cfg, token, document, lead) {
  const docId = document.name.split('/').pop();
  const crmLead = mapLeadToCrmLead(lead, document.fields?.code?.stringValue, docId);
  const fieldsToSync = [
    'name', 'phone', 'telegram', 'source',
    'interestCountry', 'intake', 'education', 'goal'
  ].filter(field => crmLead[field] !== '');

  const query = new URLSearchParams();
  fieldsToSync.forEach(field => query.append('updateMask.fieldPaths', field));

  const response = await fetchJson(
    `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/leads/${encodeURIComponent(docId)}?${query}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(toFirestoreDoc(crmLead))
    }
  );

  if (response.status !== 200) {
    throw new Error(`Firestore update failed (${response.status}): ${response.data?.error?.message || response.raw}`);
  }

  return crmLead;
}

export async function syncLeadToYimaruCrm(env, lead, { existingCaseId = '' } = {}) {
  try {
    const cfg = getCrmConfig(env);
    const token = await getAuthToken(cfg);

    if (existingCaseId) {
      const existingDocument = await findCrmLeadByCode(cfg, token, existingCaseId);
      if (existingDocument) {
        const updatedLead = await updateExistingCrmLead(cfg, token, existingDocument, lead);
        return {
          success: true,
          caseId: existingCaseId,
          leadId: existingDocument.name.split('/').pop(),
          lead: updatedLead,
          reused: true,
          updated: true
        };
      }
    }

    const leadCode = await getNextLeadCode(cfg, token);
    const docId = (Math.random().toString(36) + '0000000').substring(2, 9);
    const crmLeadData = mapLeadToCrmLead(lead, leadCode, docId);

    const writeRes = await fetchJson(
      `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/leads?documentId=${docId}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(toFirestoreDoc(crmLeadData))
      }
    );

    if (writeRes.status !== 200) {
      return {
        success: false,
        error: `Firestore error (${writeRes.status}): ${writeRes.data?.error?.message || writeRes.raw}`
      };
    }

    return {
      success: true,
      caseId: leadCode,
      leadId: docId,
      lead: crmLeadData
    };
  } catch (err) {
    console.error('[CRM-SYNC] Failed to synchronize lead to Yimaru CRM:', err.message);
    return {
      success: false,
      error: err.message
    };
  }
}
