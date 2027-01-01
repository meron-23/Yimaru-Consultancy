import { getSupabaseEnv, sbRequest } from './supabase.js';
import { syncLeadToYimaruCrm } from './crm.js';
import { consumeLocalChatLimit } from '../../server/ai/chatProtection.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuidOrNull = (val) => (val && UUID_RE.test(String(val)) ? String(val) : null);

function leadContactKeys(lead) {
  const email = String(lead.email || '').trim().toLowerCase();
  let phone = String(lead.phone || '').replace(/\D/g, '');
  if (phone.startsWith('00')) phone = phone.slice(2);
  if (phone.startsWith('0')) phone = '251' + phone.slice(1);
  else if (phone.length === 9) phone = '251' + phone;
  return [
    ...(email ? [`email:${email}`] : []),
    ...(phone ? [`phone:${phone}`] : [])
  ];
}

function leadsShareContact(first, second) {
  const contacts = new Set(leadContactKeys(first));
  return leadContactKeys(second).some(key => contacts.has(key));
}

function normalizeLeadCrmCase(lead) {
  if (!lead) return lead;
  if (!lead.crm_case_id && lead.notes && lead.notes.includes('[CRM: ')) {
    const m = lead.notes.match(/\[CRM:\s*([^\]]+)\]/);
    if (m) return { ...lead, crm_case_id: m[1].trim() };
  }
  return lead;
}

export const db = {
  isSupabaseConfigured(env) {
    return getSupabaseEnv(env).configured;
  },

  async consumeChatRateLimit(env, visitorHash) {
    if (!getSupabaseEnv(env).configured) return consumeLocalChatLimit(visitorHash);
    const result = await sbRequest(env, 'rpc/consume_website_chat_limit', {
      method: 'POST',
      body: { p_visitor_hash: visitorHash }
    });
    return Array.isArray(result) ? result[0] : result;
  },

  // ---------------- COUNTRIES ----------------

  async getCountries(env, { status, region, search, publishedOnly = false } = {}) {
    if (!getSupabaseEnv(env).configured) return [];

    let path = 'countries?select=*&order=sort.asc';
    if (publishedOnly) {
      path += '&published=eq.true';
    } else if (status && status !== 'all') {
      path += `&status=eq.${encodeURIComponent(status)}`;
    }

    const data = await sbRequest(env, path);
    let filtered = Array.isArray(data) ? data : [];

    if (region && region !== 'all') {
      filtered = filtered.filter(c => c.data?.reg === region);
    }
    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(c => {
        const nameStr = Array.isArray(c.data?.name) ? c.data.name.join(' ') : (c.data?.name || '');
        return c.id.toLowerCase().includes(q) || nameStr.toLowerCase().includes(q);
      });
    }
    return filtered;
  },

  async getCountry(env, id) {
    if (!getSupabaseEnv(env).configured) return null;
    const rows = await sbRequest(env, `countries?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
    return rows?.[0] || null;
  },

  async saveCountry(env, countryObj, { status = 'draft', featured = false, sort = null, source_url = '', source_metadata = {}, user_id = null } = {}) {
    const id = countryObj.id || countryObj.data?.id;
    if (!id) throw new Error('Country id is required');

    const now = new Date().toISOString();
    const existing = await this.getCountry(env, id).catch(() => null);
    let calculatedSort = sort;
    if (calculatedSort === null || calculatedSort === undefined) {
      if (existing?.sort !== undefined) {
        calculatedSort = existing.sort;
      } else {
        const all = await this.getCountries(env).catch(() => []);
        calculatedSort = all.length + 1;
      }
    }

    const dataObj = { ...(countryObj.data ? countryObj.data : countryObj), id };
    const payload = {
      id,
      data: dataObj,
      featured: Boolean(featured),
      sort: calculatedSort,
      status: status || 'draft',
      source_url: source_url || '',
      source_metadata: source_metadata || {},
      updated_at: now
    };

    const rows = await sbRequest(env, 'countries?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: payload
    });

    await this.logAudit(env, user_id, existing ? 'update' : 'create', 'country', id, { status: payload.status });
    return rows?.[0] || { ...payload, published: payload.status === 'published' };
  },

  async updateCountryStatus(env, id, newStatus, user_id = null) {
    const valid = ['processing', 'draft', 'needs_review', 'published', 'archived'];
    if (!valid.includes(newStatus)) throw new Error('Invalid status: ' + newStatus);

    const rows = await sbRequest(env, `countries?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: { status: newStatus, updated_at: new Date().toISOString() }
    });
    if (!rows || !rows.length) throw new Error('Country not found: ' + id);

    await this.logAudit(env, user_id, 'status_change', 'country', id, { newStatus });
    return rows[0];
  },

  async deleteCountry(env, id, user_id = null) {
    await sbRequest(env, `countries?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
    await this.logAudit(env, user_id, 'delete', 'country', id, {});
    return true;
  },

  // ---------------- SCHOLARSHIPS ----------------

  async getScholarships(env, { status, level, coverage, search, publishedOnly = false } = {}) {
    if (!getSupabaseEnv(env).configured) return [];

    let path = 'scholarships?select=*&order=sort.asc';
    if (publishedOnly) {
      path += '&published=eq.true';
    } else if (status && status !== 'all') {
      path += `&status=eq.${encodeURIComponent(status)}`;
    }

    const data = await sbRequest(env, path);
    let filtered = Array.isArray(data) ? data : [];

    if (level && level !== 'all') {
      filtered = filtered.filter(s => Array.isArray(s.data?.lv) && s.data.lv.includes(level));
    }
    if (coverage && coverage !== 'all') {
      filtered = filtered.filter(s => s.data?.cov === coverage);
    }
    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(s => {
        const nameStr = s.data?.name || s.id;
        return s.id.toLowerCase().includes(q) || nameStr.toLowerCase().includes(q);
      });
    }
    return filtered;
  },

  async getScholarship(env, id) {
    if (!getSupabaseEnv(env).configured) return null;
    const rows = await sbRequest(env, `scholarships?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
    return rows?.[0] || null;
  },

  async saveScholarship(env, scholarshipObj, { status = 'draft', featured = false, sort = null, source_url = '', source_metadata = {}, user_id = null } = {}) {
    const id = scholarshipObj.id || scholarshipObj.data?.id;
    if (!id) throw new Error('Scholarship id is required');

    const now = new Date().toISOString();
    const existing = await this.getScholarship(env, id).catch(() => null);
    let calculatedSort = sort;
    if (calculatedSort === null || calculatedSort === undefined) {
      if (existing?.sort !== undefined) {
        calculatedSort = existing.sort;
      } else {
        const all = await this.getScholarships(env).catch(() => []);
        calculatedSort = all.length + 1;
      }
    }

    const dataObj = { ...(scholarshipObj.data ? scholarshipObj.data : scholarshipObj), id };
    const payload = {
      id,
      data: dataObj,
      featured: Boolean(featured),
      sort: calculatedSort,
      status: status || 'draft',
      source_url: source_url || '',
      source_metadata: source_metadata || {},
      updated_at: now
    };

    const rows = await sbRequest(env, 'scholarships?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: payload
    });

    await this.logAudit(env, user_id, existing ? 'update' : 'create', 'scholarship', id, { status: payload.status });
    return rows?.[0] || { ...payload, published: payload.status === 'published' };
  },

  async updateScholarshipStatus(env, id, newStatus, user_id = null) {
    const valid = ['processing', 'draft', 'needs_review', 'published', 'archived'];
    if (!valid.includes(newStatus)) throw new Error('Invalid status: ' + newStatus);

    const rows = await sbRequest(env, `scholarships?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: { status: newStatus, updated_at: new Date().toISOString() }
    });
    if (!rows || !rows.length) throw new Error('Scholarship not found: ' + id);

    await this.logAudit(env, user_id, 'status_change', 'scholarship', id, { newStatus });
    return rows[0];
  },

  async deleteScholarship(env, id, user_id = null) {
    await sbRequest(env, `scholarships?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
    await this.logAudit(env, user_id, 'delete', 'scholarship', id, {});
    return true;
  },

  // ---------------- SITE CONTENT ----------------

  async getSiteContent(env) {
    if (!getSupabaseEnv(env).configured) return [];
    const data = await sbRequest(env, 'site_content?select=key,value');
    return Array.isArray(data) ? data : [];
  },

  async saveSiteContent(env, key, value, user_id = null) {
    await sbRequest(env, 'site_content?on_conflict=key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: {
        key,
        value,
        updated_at: new Date().toISOString()
      }
    });
    await this.logAudit(env, user_id, 'update', 'site_content', key, {});
    return { key, value };
  },

  // ---------------- LEADS ----------------

  async getLeads(env, { search, status } = {}) {
    if (!getSupabaseEnv(env).configured) return [];

    let path = 'leads?select=*&order=created_at.desc';
    if (status && status !== 'all') {
      path += `&status=eq.${encodeURIComponent(status)}`;
    }

    const data = await sbRequest(env, path);
    const normalized = (Array.isArray(data) ? data : []).map(normalizeLeadCrmCase);

    if (search) {
      const q = search.toLowerCase();
      return normalized.filter(l =>
        (l.name && l.name.toLowerCase().includes(q)) ||
        (l.email && l.email.toLowerCase().includes(q)) ||
        (l.phone && l.phone.toLowerCase().includes(q))
      );
    }
    return normalized;
  },

  async saveLead(env, leadData) {
    const id = asUuidOrNull(leadData.id) || crypto.randomUUID();
    const now = new Date().toISOString();
    const lead = {
      id,
      name: leadData.name || leadData.fname || '',
      email: leadData.email || null,
      phone: leadData.phone || '',
      city: leadData.city || null,
      pref: leadData.pref || leadData.contact_pref || 'tg',
      language: leadData.language || 'en',
      level: leadData.level || leadData.edu_level || leadData.edu || null,
      want: leadData.want || null,
      field: leadData.field || null,
      intake: leadData.intake || leadData.when || null,
      countries: leadData.countries || leadData.destinations || [],
      scholarship: leadData.scholarship || leadData.scholarship_id || null,
      answers: leadData.answers || leadData,
      result: leadData.result || [],
      summary: leadData.summary || '',
      consent: Boolean(leadData.consent),
      source: leadData.source || 'website',
      status: 'new',
      created_at: now,
      updated_at: now
    };

    const outcome = await sbRequest(env, 'rpc/submit_website_lead', {
      method: 'POST',
      body: { p_lead: lead }
    });
    if (outcome?.duplicate) return { duplicate: true };
    if (!outcome?.lead_id) throw new Error('Lead submission did not return a lead ID.');
    lead.id = outcome.lead_id;
    return lead;
  },

  async updateLeadCrmCase(env, leadId, caseId) {
    const now = new Date().toISOString();
    try {
      await sbRequest(env, `leads?id=eq.${encodeURIComponent(leadId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: { crm_case_id: caseId, crm_synced_at: now }
      });
    } catch {
      const existing = await sbRequest(env, `leads?select=notes&id=eq.${encodeURIComponent(leadId)}&limit=1`).catch(() => []);
      const existingNotes = existing?.[0]?.notes || '';
      const notesWithCrm = existingNotes ? `${existingNotes}\n[CRM: ${caseId}]` : `[CRM: ${caseId}]`;
      await sbRequest(env, `leads?id=eq.${encodeURIComponent(leadId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: { notes: notesWithCrm, crm_synced_at: now }
      });
    }
  },

  async syncLeadToCrm(env, leadId) {
    const currentLeads = await this.getLeads(env);
    const currentLead = currentLeads.find(item => String(item.id) === String(leadId));
    if (!currentLead) throw new Error('Lead not found');

    const matchingLead = currentLeads.find(item =>
      String(item.id) !== String(currentLead.id) &&
      item.crm_case_id &&
      leadsShareContact(item, currentLead)
    );

    const existingCaseId = currentLead.crm_case_id || matchingLead?.crm_case_id || '';
    const crmRes = await syncLeadToYimaruCrm(env, currentLead, existingCaseId ? { existingCaseId } : {});
    if (crmRes.success && crmRes.caseId) {
      await this.updateLeadCrmCase(env, currentLead.id, crmRes.caseId);
    }
    return crmRes;
  },

  async deleteLead(env, leadId, user_id = null) {
    const rows = await sbRequest(env, `leads?id=eq.${encodeURIComponent(leadId)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' }
    });
    if (!rows || !rows.length) return false;
    await this.logAudit(env, user_id, 'delete', 'lead', leadId, {});
    return true;
  },

  // ---------------- DOCUMENTS & AUDIT ----------------

  async saveDocument(env, doc) {
    if (!getSupabaseEnv(env).configured) return doc;
    try {
      const payload = {
        filename: doc.filename,
        file_type: doc.file_type,
        file_size: doc.file_size,
        raw_text: doc.raw_text,
        content_type: doc.content_type,
        detected_target_id: doc.detected_target_id,
        extraction_result: doc.extraction_result,
        missing_fields: doc.missing_fields || [],
        status: doc.status || 'extracted',
        created_by: asUuidOrNull(doc.user_id)
      };
      const rows = await sbRequest(env, 'content_documents', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: payload
      });
      return rows?.[0] || payload;
    } catch (err) {
      console.warn('[DB] saveDocument failed:', err.message);
      return doc;
    }
  },

  async logAudit(env, user_id, action, entity_type, entity_id, changes = {}) {
    if (!getSupabaseEnv(env).configured) return;
    try {
      await sbRequest(env, 'audit_logs', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: {
          user_id: asUuidOrNull(user_id),
          action,
          entity_type,
          entity_id: String(entity_id),
          changes
        }
      });
    } catch {
      // Quiet ignore so audit logging never breaks main operations
    }
  },

  // ---------------- STATS ----------------

  async getStats(env) {
    const [countries, scholarships, leads, leadCounts, chatStats, aiNotes] = await Promise.all([
      this.getCountries(env).catch(() => []),
      this.getScholarships(env).catch(() => []),
      this.getLeads(env).catch(() => []),
      this.getLeadCounts(env),
      this.getChatLogCounts(env),
      this.getAiNotes(env).catch(() => [])
    ]);

    return {
      countries: {
        total: countries.length,
        published: countries.filter(c => c.status === 'published').length,
        draft: countries.filter(c => c.status === 'draft').length,
        needs_review: countries.filter(c => c.status === 'needs_review').length,
        archived: countries.filter(c => c.status === 'archived').length
      },
      scholarships: {
        total: scholarships.length,
        published: scholarships.filter(s => s.status === 'published').length,
        draft: scholarships.filter(s => s.status === 'draft').length,
        needs_review: scholarships.filter(s => s.status === 'needs_review').length,
        archived: scholarships.filter(s => s.status === 'archived').length
      },
      leads: {
        total: leadCounts.total,
        new: leadCounts.new,
        unsynced: leads.filter(l => !l.crm_case_id).length
      },
      chat: chatStats,
      notes: {
        total: aiNotes.length,
        active: aiNotes.filter(n => n.active).length
      },
      isSupabaseConnected: getSupabaseEnv(env).configured
    };
  },

  // ---------------- CHAT LOGS ----------------

  async getLeadCounts(env) {
    if (!getSupabaseEnv(env).configured) return { total: 0, new: 0 };

    const cfg = getSupabaseEnv(env);
    const count = async filters => {
      const query = new URLSearchParams({ select: 'id' });
      for (const [column, value] of Object.entries(filters)) query.set(column, `eq.${value}`);
      const response = await fetch(`${cfg.url}/rest/v1/leads?${query}`, {
        method: 'HEAD',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Prefer: 'count=exact'
        }
      });
      if (!response.ok) {
        throw new Error(`Failed to count student leads: Supabase returned HTTP ${response.status}.`);
      }

      const match = (response.headers.get('Content-Range') || '').match(/\/(\d+)$/);
      if (!match) throw new Error('Failed to count student leads: Supabase omitted the exact count.');
      return Number(match[1]);
    };

    const [total, newLeads] = await Promise.all([
      count({}),
      count({ status: 'new' })
    ]);
    return { total, new: newLeads };
  },

  async getChatLogCounts(env) {
    if (!getSupabaseEnv(env).configured) {
      return { total: 0, flagged: 0, unreviewed: 0 };
    }

    const cfg = getSupabaseEnv(env);
    const count = async filters => {
      const query = new URLSearchParams({ select: 'id' });
      for (const [column, value] of Object.entries(filters)) query.set(column, `eq.${value}`);
      const response = await fetch(`${cfg.url}/rest/v1/chat_logs?${query}`, {
        method: 'HEAD',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Prefer: 'count=exact'
        }
      });
      if (!response.ok) {
        throw new Error(`Failed to count chat logs: Supabase returned HTTP ${response.status}.`);
      }

      const contentRange = response.headers.get('Content-Range') || '';
      const match = contentRange.match(/\/(\d+)$/);
      if (!match) throw new Error('Failed to count chat logs: Supabase omitted the exact count.');
      return Number(match[1]);
    };

    const [total, flagged, unreviewed] = await Promise.all([
      count({}),
      count({ flagged: true }),
      count({ reviewed: false })
    ]);
    return { total, flagged, unreviewed };
  },

  async saveChatLog(env, logData) {
    if (!getSupabaseEnv(env).configured) return logData;
    const payload = {
      session: logData.session || 'unknown',
      lang: logData.lang || 'en',
      question: logData.question || '',
      answer: logData.answer || '',
      model: logData.model || 'gemini-flash-latest',
      status: logData.status || 'ok',
      handoff: Boolean(logData.handoff),
      flagged: Boolean(logData.flagged),
      flag_note: logData.flag_note || null,
      reviewed: Boolean(logData.reviewed),
      reviewed_by: asUuidOrNull(logData.reviewed_by),
      page: logData.page || '/'
    };

    try {
      const rows = await sbRequest(env, 'chat_logs', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: payload
      });
      return rows?.[0] || payload;
    } catch (err) {
      console.error('[DB] saveChatLog failed:', err.message);
      return payload;
    }
  },

  async getChatLogs(env, { session, lang, flagged, reviewed, limit = 100, offset = 0 } = {}) {
    if (!getSupabaseEnv(env).configured) return [];

    let path = `chat_logs?select=*&order=created_at.desc&limit=${limit}&offset=${offset}`;
    if (session) path += `&session=eq.${encodeURIComponent(session)}`;
    if (lang) path += `&lang=eq.${encodeURIComponent(lang)}`;
    if (typeof flagged === 'boolean') path += `&flagged=eq.${flagged}`;
    if (typeof reviewed === 'boolean') path += `&reviewed=eq.${reviewed}`;

    const data = await sbRequest(env, path);
    return Array.isArray(data) ? data : [];
  },

  async updateChatLog(env, id, updates) {
    const allowedUpdates = {};
    for (const key of ['flagged', 'reviewed']) {
      if (Object.prototype.hasOwnProperty.call(updates, key)) {
        if (typeof updates[key] !== 'boolean') throw new Error(`${key} must be a boolean`);
        allowedUpdates[key] = updates[key];
      }
    }
    if (!Object.keys(allowedUpdates).length) throw new Error('No valid chat log updates provided');

    const rows = await sbRequest(env, `chat_logs?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: allowedUpdates
    });
    if (!rows || !rows.length) throw new Error('Chat log not found');
    return rows[0];
  },

  // ---------------- AI KNOWLEDGE NOTES ----------------

  async getAiNotes(env, { activeOnly = false } = {}) {
    if (!getSupabaseEnv(env).configured) return [];
    let path = 'ai_notes?select=*&order=id.asc';
    if (activeOnly) path += '&active=eq.true';
    const data = await sbRequest(env, path);
    return Array.isArray(data) ? data : [];
  },

  async saveAiNote(env, { title, body, active = true, source = 'Advisor' }) {
    const rows = await sbRequest(env, 'ai_notes', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        title: title.trim(),
        body: body.trim(),
        active: Boolean(active),
        source: source || 'Advisor'
      }
    });
    return rows?.[0];
  },

  async updateAiNote(env, id, updates) {
    const rows = await sbRequest(env, `ai_notes?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: { ...updates, updated_at: new Date().toISOString() }
    });
    if (!rows || !rows.length) throw new Error('AI note not found');
    return rows[0];
  },

  async deleteAiNote(env, id) {
    await sbRequest(env, `ai_notes?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
    return { success: true };
  }
};
