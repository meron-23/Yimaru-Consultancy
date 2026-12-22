function getCrmConfig() {
  const url = process.env.CRM_SUPABASE_URL?.trim();
  const serviceKey = (
    process.env.CRM_SUPABASE_SECRET_KEY ||
    process.env.CRM_SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!url || !serviceKey) {
    throw new Error('CRM Supabase is not configured. Set CRM_SUPABASE_URL and a CRM Supabase secret/service-role key on the website server.');
  }
  if (serviceKey.startsWith('sb_publishable_')) {
    throw new Error('The CRM Supabase key is publishable. Configure a secret key (sb_secret_...) or legacy service_role key on the website server.');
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

/**
 * Standard country name normalizer matching Yimaru CRM's COUNTRIES list
 */
const CRM_COUNTRIES_MAP = {
  'germany': 'Germany',
  'de': 'Germany',
  'italy': 'Italy',
  'it': 'Italy',
  'hungary': 'Hungary',
  'hu': 'Hungary',
  'austria': 'Austria',
  'at': 'Austria',
  'cyprus': 'Cyprus',
  'cy': 'Cyprus',
  'poland': 'Poland',
  'pl': 'Poland',
  'czechia': 'Czech Republic',
  'czech republic': 'Czech Republic',
  'cz': 'Czech Republic',
  'france': 'France',
  'fr': 'France',
  'netherlands': 'Netherlands',
  'nl': 'Netherlands',
  'belgium': 'Belgium',
  'be': 'Belgium',
  'sweden': 'Sweden',
  'se': 'Sweden',
  'finland': 'Finland',
  'fi': 'Finland',
  'ireland': 'Ireland',
  'ie': 'Ireland',
  'uk': 'United Kingdom',
  'united kingdom': 'United Kingdom',
  'england': 'United Kingdom',
  'gb': 'United Kingdom',
  'usa': 'USA',
  'us': 'USA',
  'united states': 'USA',
  'united states of america': 'USA',
  'canada': 'Canada',
  'ca': 'Canada',
  'australia': 'Australia',
  'au': 'Australia',
  'new zealand': 'New Zealand',
  'nz': 'New Zealand',
  'china': 'China',
  'cn': 'China',
  'india': 'India',
  'in': 'India',
  'turkey': 'Turkey',
  'tr': 'Turkey',
  'türkiye': 'Turkey',
  'dubai': 'Dubai (UAE)',
  'uae': 'Dubai (UAE)',
  'russia': 'Russia',
  'ru': 'Russia',
  'south korea': 'South Korea',
  'korea': 'South Korea',
  'kr': 'South Korea',
  'japan': 'Japan',
  'jp': 'Japan',
  'rwanda': 'Rwanda'
};

function normalizeCountry(raw) {
  if (!raw) return '';
  const clean = String(raw).trim().toLowerCase();
  return CRM_COUNTRIES_MAP[clean] || (raw.charAt(0).toUpperCase() + raw.slice(1));
}

async function crmRequest(config, path, options = {}) {
  let response;
  const headers = {
    apikey: config.serviceKey,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {})
  };
  if (!config.serviceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${config.serviceKey}`;
  }
  try {
    response = await fetch(`${config.url}/rest/v1/${path}`, {
      ...options,
      headers
    });
  } catch (err) {
    throw new Error(`CRM Supabase request failed: ${err.message}`);
  }

  const raw = await response.text();
  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }
  if (!response.ok) {
    const message = data && typeof data === 'object'
      ? data.message || data.error || data.hint || raw
      : raw;
    throw new Error(`CRM Supabase error (${response.status}): ${message || response.statusText}`);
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

/**
 * Transform a lead from Yimaru Consulting Website into a Yimaru CRM Lead record
 */
export function mapLeadToCrmLead(lead, leadCode, docId) {
  const now = new Date().toISOString();
  const answers = lead.answers || {};

  // Normalize target countries
  const rawCountries = Array.isArray(lead.countries) ? lead.countries : (lead.countries ? [lead.countries] : []);
  const targetCountries = rawCountries.map(normalizeCountry).filter(Boolean);
  const primaryCountry = targetCountries[0] || (lead.result && lead.result[0] ? normalizeCountry(String(lead.result[0].country || lead.result[0]).split(' ')[0]) : '');

  // Format intake
  const intake = formatWebsiteIntake(lead.intake || answers.intake);

  // Format education level
  let education = lead.level || answers.education || '';
  if (education === 'g12now' || education === 'g12') education = 'Highschool';
  if (education === 'ba' || education === 'bachelor') education = "Bachelor's Degree";
  if (education === 'ma' || education === 'masters') education = "Master's Degree";

  // Format goal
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
    intake: intake,
    education: education,
    goal: goal,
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

/**
 * Transform a lead from Yimaru Consulting Website into a full Yimaru CRM Student record
 */
export function mapLeadToCrmStudent(lead, caseId) {
  const now = new Date().toISOString();
  const answers = lead.answers || {};
  const graduationDate = String(answers.graduationDate || '');

  // Normalize target countries
  const rawCountries = Array.isArray(lead.countries) ? lead.countries : (lead.countries ? [lead.countries] : []);
  const targetCountries = rawCountries.map(normalizeCountry).filter(Boolean);
  const primaryCountry = targetCountries[0] || (lead.result && lead.result[0] ? normalizeCountry(lead.result[0].split(' ')[0]) : '');

  // Determine funding / sponsorship type
  const isScholarship = Boolean(
    lead.scholarship ||
    (lead.answers && lead.answers.funding && /scholarship/i.test(lead.answers.funding)) ||
    (lead.summary && /scholarship/i.test(lead.summary))
  );
  const sponsorType = isScholarship ? 'scholarship' : 'self';

  // Format intake
  const intake = formatWebsiteIntake(lead.intake || answers.intake);

  // Format education level
  let education = lead.level || answers.education || '';
  if (education === 'ba' || education === 'bachelor') education = "Bachelor's Degree";
  if (education === 'ma' || education === 'masters') education = "Master's Degree";

  // Build activity log note
  const noteId = Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
  const notes = [
    {
      id: noteId,
      ts: now,
      author: 'Website Lead Capture',
      text: `Lead generated from website study plan checker.\n` +
            `Preferred contact: ${lead.pref || 'phone'}\n` +
            `City: ${lead.city || 'N/A'}\n` +
            (lead.summary ? `\nAssessment Summary:\n${lead.summary}` : ''),
      kind: 'stage'
    }
  ];

  return {
    id: caseId,
    createdAt: now,
    updatedAt: now,
    fullName: (lead.name || 'Anonymous Student').trim(),
    phone: lead.phone || '',
    email: lead.email || '',
    source: 'Website',
    age: answers.age ? String(answers.age) : '',
    education: education,
    gpa: answers.gpa ? String(answers.gpa) : '',
    graduationYear: answers.graduationYear ? String(answers.graduationYear) : /^\d{4}-\d{2}$/.test(graduationDate) ? graduationDate.slice(0, 4) : '',
    fieldOfStudy: lead.field || answers.field || '',
    englishProficiency: answers.english || '',
    workExperience: answers.work_exp || answers.workExperience || '',
    studyLevel: lead.want || '',
    targetCountries: targetCountries,
    budget: answers.funding || lead.scholarship || '',
    sponsor: answers.funding || '',
    sponsorRelationship: '',
    previousVisaHistory: answers.visa_history || '',
    previousRefusals: '',
    passportStatus: answers.passport || '',
    intendedIntake: intake,
    risk: '',
    sponsorType: sponsorType,
    packageType: '',
    payments: {
      registration: { paid: false, amount: '', date: '' },
      payment1: { paid: false, amount: '', date: '' },
      payment2: { paid: false, amount: '', date: '' }
    },
    assessmentNotes: lead.summary || '',
    strategy: {
      country: primaryCountry,
      university: '',
      program: '',
      admissionRoute: '',
      funding: sponsorType,
      visaRoute: ''
    },
    stage: 'lead',
    officer: 'Owner',
    archived: false,
    applications: [],
    financial: {},
    financialNotes: '',
    visaCountry: primaryCountry,
    visa: {},
    qcPassed: false,
    qcNotes: '',
    appointment: { requested: false, confirmed: false, biometrics: false, submitted: false, date: '' },
    interview: { mock1: false, difficult: false, mock2: false, ready: false },
    decision: '',
    notes: notes
  };
}

/**
 * Synchronizes a website lead to the Yimaru CRM Supabase `crm_records` table.
 */
export async function syncLeadToYimaruCrm(lead, { existingCaseId = '' } = {}) {
  try {
    // During automated test suite runs, simulate successful sync without creating dummy records in live CRM
    if (process.env.NODE_ENV === 'test' && !process.env.ENABLE_CRM_TEST_WRITE) {
      if (existingCaseId) {
        return {
          success: true,
          caseId: existingCaseId,
          reused: true,
          updated: true
        };
      }
      const mockCode = 'L-MOCK';
      const mockDocId = 'mock' + Date.now().toString(36);
      const crmLead = mapLeadToCrmLead(lead, mockCode, mockDocId);
      console.log(`[CRM-SYNC] (Test Mode) Simulated lead sync for: ${crmLead.name} -> ${mockCode}`);
      return {
        success: true,
        caseId: mockCode,
        leadId: mockDocId,
        lead: crmLead
      };
    }

    const config = getCrmConfig();
    const rows = await getCrmLeads(config);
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
      await saveCrmLead(config, {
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
    await saveCrmLead(config, {
      collection: 'leads',
      id: stableId,
      payload: crmLeadData,
      updated_at: crmLeadData.updatedAt
    });

    console.log(`[CRM-SYNC] Successfully added website lead to Yimaru CRM leads: ${leadCode} (${crmLeadData.name})`);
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

export default {
  syncLeadToYimaruCrm,
  mapLeadToCrmLead,
  mapLeadToCrmStudent
};
