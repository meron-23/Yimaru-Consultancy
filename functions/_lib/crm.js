/**
 * Edge-compatible Yimaru CRM sync using the Supabase REST API.
 */

function getCrmConfig(env = {}) {
  const url = env.CRM_SUPABASE_URL?.trim();
  const serviceKey = (
    env.CRM_SUPABASE_SECRET_KEY ||
    env.CRM_SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!url || !serviceKey) {
    throw new Error('CRM Supabase is not configured. Set CRM_SUPABASE_URL and a CRM Supabase secret/service-role key in the website server environment.');
  }
  if (serviceKey.startsWith('sb_publishable_')) {
    throw new Error('The CRM Supabase key is publishable. Configure a secret key (sb_secret_...) or legacy service_role key in the website server environment.');
  }
  return { url: url.replace(/\/+$/, ''), serviceKey };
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

async function crmRequest(config, path, options = {}) {
  let res;
  const headers = {
    apikey: config.serviceKey,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {})
  };
  if (!config.serviceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${config.serviceKey}`;
  }
  try {
    res = await fetch(`${config.url}/rest/v1/${path}`, {
      ...options,
      headers
    });
  } catch (err) {
    throw new Error(`CRM Supabase request failed: ${err.message}`);
  }
  const raw = await res.text();
  let data = {};
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = {};
    }
  }
  if (!res.ok) {
    const message = data && typeof data === 'object'
      ? data.message || data.error || data.hint || raw
      : raw;
    throw new Error(`CRM Supabase error (${res.status}): ${message || res.statusText}`);
  }
  return data;
}

async function getCrmLeads(config) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const query = new URLSearchParams({
      select: 'id,payload',
      collection: 'eq.leads',
      order: 'id.asc',
      limit: String(pageSize),
      offset: String(offset)
    });
    const page = await crmRequest(config, `crm_records?${query}`);
    rows.push(...(Array.isArray(page) ? page : []));
    if (!Array.isArray(page) || page.length < pageSize) return rows;
  }
}

function nextLeadCode(rows) {
  const max = rows.reduce((highest, row) => {
    const match = /^L-(\d+)$/.exec(row.payload?.code || '');
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);
  return `L-${String(max + 1).padStart(3, '0')}`;
}

function getSyncedFields(lead, caseId, recordId) {
  const mapped = mapLeadToCrmLead(lead, caseId, recordId);
  return Object.fromEntries(
    ['name', 'phone', 'telegram', 'source', 'interestCountry', 'intake', 'education', 'goal']
      .filter(field => mapped[field] !== '')
      .map(field => [field, mapped[field]])
  );
}

async function saveCrmLead(config, record) {
  const query = new URLSearchParams({ on_conflict: 'collection,id' });
  return crmRequest(config, `crm_records?${query}`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify(record)
  });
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

export async function syncLeadToYimaruCrm(env, lead, { existingCaseId = '' } = {}) {
  try {
    const cfg = getCrmConfig(env);
    const rows = await getCrmLeads(cfg);
    const stableId = `web-${lead.id}`;
    const existing = (existingCaseId
      ? rows.find(row => row.payload?.code === existingCaseId)
      : null) || rows.find(row => row.id === stableId);

    if (existing) {
      const currentPayload = existing.payload && typeof existing.payload === 'object' && !Array.isArray(existing.payload)
        ? existing.payload
        : {};
      const syncedFields = getSyncedFields(lead, currentPayload.code || existingCaseId, existing.id);
      const crmLead = {
        ...currentPayload,
        ...syncedFields,
        id: existing.id,
        code: currentPayload.code || existingCaseId,
        updatedAt: new Date().toISOString()
      };
      await saveCrmLead(cfg, {
        collection: 'leads',
        id: existing.id,
        payload: crmLead,
        updated_at: crmLead.updatedAt
      });
      return {
        success: true,
        caseId: crmLead.code,
        leadId: existing.id,
        lead: crmLead,
        reused: true,
        updated: true
      };
    }

    const leadCode = nextLeadCode(rows);
    const crmLeadData = mapLeadToCrmLead(lead, leadCode, stableId);
    await saveCrmLead(cfg, {
      collection: 'leads',
      id: stableId,
      payload: crmLeadData,
      updated_at: crmLeadData.updatedAt
    });

    return {
      success: true,
      caseId: leadCode,
      leadId: stableId,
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
