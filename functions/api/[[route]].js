import { getSupabaseEnv } from '../_lib/supabase.js';
import { authenticateAdmin, requireAuth } from '../_lib/auth.js';
import { db } from '../_lib/db.js';
import {
  handleChatRequest,
  handleExtractRequest,
  getKnowledgeText,
  extractTextFromUrlEdge,
  processWithAIEdge,
  regenerateTranslationEdge
} from '../_lib/ai.js';

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
}

function jsonResponse(request, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(request)
    }
  });
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const parts = subPath ? subPath.split('/').map(p => decodeURIComponent(p)) : [];
  const method = request.method.toUpperCase();

  try {
    // ------------------------------------------------------------------
    // 1. PUBLIC ENDPOINTS
    // ------------------------------------------------------------------
    if (method === 'GET' && subPath === 'config') {
      const cfg = getSupabaseEnv(env);
      return jsonResponse(request, {
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.anonKey,
        isSupabaseConfigured: cfg.configured,
        hasSupabaseUrl: cfg.hasUrl,
        hasSupabaseAnonKey: cfg.hasAnonKey,
        hasSupabaseServiceKey: cfg.hasServiceKey,
        hasAiConfigured: Boolean(env.GEMINI_API_KEY || env.GEMINI_KEY || env.OPENAI_API_KEY),
        supabaseError: null,
        runtime: 'cloudflare-pages'
      });
    }

    if (method === 'GET' && subPath === 'public/content') {
      const [countries, scholarships, siteContent] = await Promise.all([
        db.getCountries(env, { publishedOnly: true }),
        db.getScholarships(env, { publishedOnly: true }),
        db.getSiteContent(env)
      ]);
      return jsonResponse(request, {
        countries: countries.map(c => ({ id: c.id, data: c.data, featured: c.featured, sort: c.sort })),
        scholarships: scholarships.map(s => ({ id: s.id, data: s.data, featured: s.featured, sort: s.sort })),
        site_content: siteContent
      });
    }

    if (method === 'POST' && subPath === 'leads') {
      const leadData = await readJsonBody(request);
      if (!leadData || (!leadData.phone && !leadData.email)) {
        return jsonResponse(request, { error: 'Phone or email is required' }, 400);
      }
      const lead = await db.saveLead(env, leadData);
      if (lead.duplicate) {
        return jsonResponse(request, {
          code: 'DUPLICATE_LEAD',
          error: 'You already filled this form.'
        }, 409);
      }
      return jsonResponse(request, { success: true, leadId: lead.id }, 201);
    }

    // ------------------------------------------------------------------
    // 2. AUTHENTICATION
    // ------------------------------------------------------------------
    if (method === 'POST' && subPath === 'auth/login') {
      const { email, password } = await readJsonBody(request);
      if (!email || !password) {
        return jsonResponse(request, { error: 'Email and password are required' }, 400);
      }
      try {
        const { user, token } = await authenticateAdmin(env, email, password);
        return jsonResponse(request, { success: true, user, token });
      } catch (err) {
        return jsonResponse(request, { error: err.message || 'Authentication failed' }, 401);
      }
    }

    if (method === 'POST' && subPath === 'auth/logout') {
      return jsonResponse(request, { success: true, message: 'Logged out successfully' });
    }

    if (method === 'GET' && subPath === 'auth/me') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);
      return jsonResponse(request, { user });
    }

    // ------------------------------------------------------------------
    // 3. DASHBOARD STATS
    // ------------------------------------------------------------------
    if (method === 'GET' && subPath === 'stats') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);
      const stats = await db.getStats(env);
      return jsonResponse(request, stats);
    }

    // ------------------------------------------------------------------
    // 4. COUNTRIES
    // ------------------------------------------------------------------
    if (parts[0] === 'countries') {
      if (parts.length === 1 && method === 'GET') {
        const authHeader = request.headers.get('Authorization');
        const publishedOnlyParam = url.searchParams.get('publishedOnly');
        const isPublic = !authHeader || publishedOnlyParam === 'true';
        const countries = await db.getCountries(env, {
          status: url.searchParams.get('status') || undefined,
          region: url.searchParams.get('region') || undefined,
          search: url.searchParams.get('search') || undefined,
          publishedOnly: isPublic
        });
        return jsonResponse(request, countries);
      }

      if (parts.length === 2 && method === 'GET') {
        const country = await db.getCountry(env, parts[1]);
        if (!country) return jsonResponse(request, { error: 'Country not found' }, 404);
        if (!request.headers.get('Authorization') && country.status !== 'published') {
          return jsonResponse(request, { error: 'Country not found' }, 404);
        }
        return jsonResponse(request, country);
      }

      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);

      if (parts.length === 1 && method === 'POST') {
        const body = await readJsonBody(request);
        const { data, status = 'draft', featured = false, sort = null, source_url = '', source_metadata = {} } = body;
        if (!data || !data.id) return jsonResponse(request, { error: 'Country data with valid id is required' }, 400);
        const saved = await db.saveCountry(env, data, { status, featured, sort, source_url, source_metadata, user_id: user.id });
        return jsonResponse(request, { success: true, country: saved }, 201);
      }

      if (parts.length === 2 && method === 'PUT') {
        const body = await readJsonBody(request);
        const { data, status, featured, sort, source_url, source_metadata } = body;
        const countryObj = data ? { ...data, id: parts[1] } : { id: parts[1] };
        const saved = await db.saveCountry(env, countryObj, { status, featured, sort, source_url, source_metadata, user_id: user.id });
        return jsonResponse(request, { success: true, country: saved });
      }

      if (parts.length === 3 && parts[2] === 'status' && method === 'PATCH') {
        const { status } = await readJsonBody(request);
        if (!status) return jsonResponse(request, { error: 'Status is required' }, 400);
        const updated = await db.updateCountryStatus(env, parts[1], status, user.id);
        return jsonResponse(request, { success: true, country: updated });
      }

      if (parts.length === 2 && method === 'DELETE') {
        await db.deleteCountry(env, parts[1], user.id);
        return jsonResponse(request, { success: true, message: 'Country deleted successfully' });
      }
    }

    // ------------------------------------------------------------------
    // 5. SCHOLARSHIPS
    // ------------------------------------------------------------------
    if (parts[0] === 'scholarships') {
      if (parts.length === 1 && method === 'GET') {
        const authHeader = request.headers.get('Authorization');
        const publishedOnlyParam = url.searchParams.get('publishedOnly');
        const isPublic = !authHeader || publishedOnlyParam === 'true';
        const scholarships = await db.getScholarships(env, {
          status: url.searchParams.get('status') || undefined,
          level: url.searchParams.get('level') || undefined,
          coverage: url.searchParams.get('coverage') || undefined,
          search: url.searchParams.get('search') || undefined,
          publishedOnly: isPublic
        });
        return jsonResponse(request, scholarships);
      }

      if (parts.length === 2 && method === 'GET') {
        const scholarship = await db.getScholarship(env, parts[1]);
        if (!scholarship) return jsonResponse(request, { error: 'Scholarship not found' }, 404);
        if (!request.headers.get('Authorization') && scholarship.status !== 'published') {
          return jsonResponse(request, { error: 'Scholarship not found' }, 404);
        }
        return jsonResponse(request, scholarship);
      }

      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);

      if (parts.length === 1 && method === 'POST') {
        const body = await readJsonBody(request);
        const { data, status = 'draft', featured = false, sort = null, source_url = '', source_metadata = {} } = body;
        if (!data || !data.id) return jsonResponse(request, { error: 'Scholarship data with valid id is required' }, 400);
        const saved = await db.saveScholarship(env, data, { status, featured, sort, source_url, source_metadata, user_id: user.id });
        return jsonResponse(request, { success: true, scholarship: saved }, 201);
      }

      if (parts.length === 2 && method === 'PUT') {
        const body = await readJsonBody(request);
        const { data, status, featured, sort, source_url, source_metadata } = body;
        const schObj = data ? { ...data, id: parts[1] } : { id: parts[1] };
        const saved = await db.saveScholarship(env, schObj, { status, featured, sort, source_url, source_metadata, user_id: user.id });
        return jsonResponse(request, { success: true, scholarship: saved });
      }

      if (parts.length === 3 && parts[2] === 'status' && method === 'PATCH') {
        const { status } = await readJsonBody(request);
        if (!status) return jsonResponse(request, { error: 'Status is required' }, 400);
        const updated = await db.updateScholarshipStatus(env, parts[1], status, user.id);
        return jsonResponse(request, { success: true, scholarship: updated });
      }

      if (parts.length === 2 && method === 'DELETE') {
        await db.deleteScholarship(env, parts[1], user.id);
        return jsonResponse(request, { success: true, message: 'Scholarship deleted successfully' });
      }
    }

    // ------------------------------------------------------------------
    // 6. AI CONTENT INGESTION & TRANSLATION
    // ------------------------------------------------------------------
    if (method === 'POST' && subPath === 'ai/upload') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);

      let rawText = '';
      let sourceUrl = '';
      let filename = '';
      let fileType = 'text';
      let fileSize = 0;
      let contentType = 'auto';

      const reqContentType = request.headers.get('Content-Type') || '';
      if (reqContentType.includes('multipart/form-data')) {
        const form = await request.formData();
        const file = form.get('file');
        const urlField = form.get('url');
        const textField = form.get('text');
        const sourceUrlField = form.get('sourceUrl');
        contentType = String(form.get('contentType') || 'auto');

        if (file && typeof file === 'object' && typeof file.text === 'function' && file.size > 0) {
          filename = file.name || 'document';
          fileType = file.type || 'application/octet-stream';
          fileSize = file.size;
          const ext = filename.split('.').pop().toLowerCase();
          if (fileType.startsWith('text/') || ['txt', 'md', 'csv'].includes(ext)) {
            rawText = (await file.text()).trim();
          } else {
            return jsonResponse(request, {
              error: 'Binary PDF/DOCX extraction is not supported on Cloudflare Pages Free tier. Please paste the text or provide the official webpage URL instead.'
            }, 422);
          }
        } else if (urlField) {
          sourceUrl = String(urlField).trim();
          const fetched = await extractTextFromUrlEdge(sourceUrl);
          rawText = fetched.text;
          fileType = 'url';
          fileSize = rawText.length;
        } else if (textField) {
          rawText = String(textField).trim();
          sourceUrl = sourceUrlField ? String(sourceUrlField) : '';
          fileSize = rawText.length;
        }
      } else {
        const body = await readJsonBody(request);
        contentType = body.contentType || 'auto';
        if (body.url) {
          sourceUrl = String(body.url).trim();
          const fetched = await extractTextFromUrlEdge(sourceUrl);
          rawText = fetched.text;
          fileType = 'url';
          fileSize = rawText.length;
        } else if (body.text) {
          rawText = String(body.text).trim();
          sourceUrl = body.sourceUrl || '';
          fileSize = rawText.length;
        }
      }

      if (!rawText) {
        return jsonResponse(request, {
          error: 'Please provide a file to upload, an official website URL, or source text.'
        }, 400);
      }
      if (rawText.length < 20) {
        return jsonResponse(request, {
          error: 'Extracted content is too short or empty to perform structured analysis.'
        }, 422);
      }

      const aiResult = await processWithAIEdge(env, {
        text: rawText,
        contentType,
        sourceUrl,
        filename
      });

      await db.saveDocument(env, {
        filename: filename || (sourceUrl ? new URL(sourceUrl).hostname : 'Text Input'),
        file_type: fileType,
        file_size: fileSize,
        raw_text: rawText.slice(0, 5000),
        content_type: aiResult.contentType,
        detected_target_id: aiResult.data.id,
        extraction_result: aiResult.data,
        missing_fields: aiResult.missingFields,
        status: 'extracted',
        user_id: user.id
      });

      return jsonResponse(request, {
        success: true,
        contentType: aiResult.contentType,
        data: aiResult.data,
        missingFields: aiResult.missingFields,
        sourceMetadata: aiResult.sourceMetadata
      });
    }

    if (method === 'POST' && subPath === 'ai/regenerate-translation') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);

      const { field, lang, textEn, context: trContext } = await readJsonBody(request);
      if (!lang || !textEn) {
        return jsonResponse(request, { error: 'lang and textEn are required' }, 400);
      }
      const translation = await regenerateTranslationEdge(env, { field, lang, textEn, context: trContext });
      return jsonResponse(request, { success: true, translation });
    }

    // ------------------------------------------------------------------
    // 7. LEADS MANAGEMENT
    // ------------------------------------------------------------------
    if (parts[0] === 'leads') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);

      if (parts.length === 1 && method === 'GET') {
        const leads = await db.getLeads(env, {
          search: url.searchParams.get('search') || undefined,
          status: url.searchParams.get('status') || undefined
        });
        return jsonResponse(request, leads);
      }

      if (parts.length === 2 && method === 'DELETE') {
        const deleted = await db.deleteLead(env, parts[1], user.id);
        if (!deleted) return jsonResponse(request, { error: 'Lead not found' }, 404);
        return jsonResponse(request, { success: true });
      }

      if (parts.length === 3 && parts[2] === 'sync-crm' && method === 'POST') {
        try {
          const syncRes = await db.syncLeadToCrm(env, parts[1]);
          if (syncRes.success) {
            const message = syncRes.updated
              ? `Updated existing Yimaru CRM lead ${syncRes.caseId}`
              : syncRes.reused
              ? `Already linked to Yimaru CRM as ${syncRes.caseId}`
              : `Synced to Yimaru CRM Leads as ${syncRes.caseId}`;
            return jsonResponse(request, {
              success: true,
              caseId: syncRes.caseId,
              reused: Boolean(syncRes.reused),
              updated: Boolean(syncRes.updated),
              message
            });
          }
          return jsonResponse(request, { error: syncRes.error || 'Failed to sync to Yimaru CRM' }, 502);
        } catch (err) {
          const status = err.message === 'Lead not found' ? 404 : 500;
          return jsonResponse(request, { error: 'Sync failed: ' + err.message }, status);
        }
      }
    }

    // ------------------------------------------------------------------
    // 8. SITE CONTENT
    // ------------------------------------------------------------------
    if (parts[0] === 'site-content') {
      if (parts.length === 1 && method === 'GET') {
        const content = await db.getSiteContent(env);
        return jsonResponse(request, content);
      }

      if (parts.length === 2 && method === 'PUT') {
        const user = await requireAuth(request, env);
        if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);
        const { value } = await readJsonBody(request);
        const updated = await db.saveSiteContent(env, parts[1], value, user.id);
        return jsonResponse(request, { success: true, item: updated });
      }
    }

    // ------------------------------------------------------------------
    // 9. AI CHAT ASSISTANT & KNOWLEDGE
    // ------------------------------------------------------------------
    if (method === 'POST' && subPath === 'chat') {
      const { lang, messages, profile, session, page } = await readJsonBody(request);
      const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '127.0.0.1';
      const result = await handleChatRequest(env, { ip, lang, messages, profile, session, page });
      if (result.error === 'busy') return jsonResponse(request, { error: 'busy' }, 429);
      if (result.error) return jsonResponse(request, { error: result.error }, result.status || 500);
      return jsonResponse(request, { reply: result.reply });
    }

    if (method === 'POST' && subPath === 'extract') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);
      const { mode, text, url: srcUrl } = await readJsonBody(request);
      const result = await handleExtractRequest(env, { mode, text, url: srcUrl });
      return jsonResponse(request, { success: true, result });
    }

    if (method === 'GET' && subPath === 'chat/knowledge-preview') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);
      const knowledge = await getKnowledgeText(env, true);
      return jsonResponse(request, { knowledge, length: knowledge.length });
    }

    if (parts[0] === 'chat' && parts[1] === 'logs') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);

      if (parts.length === 2 && method === 'GET') {
        const flaggedParam = url.searchParams.get('flagged');
        const reviewedParam = url.searchParams.get('reviewed');
        const limitParam = url.searchParams.get('limit');
        const offsetParam = url.searchParams.get('offset');
        const logs = await db.getChatLogs(env, {
          lang: url.searchParams.get('lang') || undefined,
          session: url.searchParams.get('session') || undefined,
          flagged: flaggedParam !== null ? flaggedParam === 'true' : undefined,
          reviewed: reviewedParam !== null ? reviewedParam === 'true' : undefined,
          limit: limitParam ? parseInt(limitParam, 10) : 100,
          offset: offsetParam ? parseInt(offsetParam, 10) : 0
        });
        return jsonResponse(request, { logs });
      }

      if (parts.length === 3 && method === 'PUT') {
        const updates = await readJsonBody(request);
        const updated = await db.updateChatLog(env, parts[2], updates);
        return jsonResponse(request, { success: true, log: updated });
      }
    }

    // ------------------------------------------------------------------
    // 10. AI KNOWLEDGE NOTES
    // ------------------------------------------------------------------
    if (parts[0] === 'ai' && parts[1] === 'notes') {
      const user = await requireAuth(request, env);
      if (!user) return jsonResponse(request, { error: 'Authentication required.' }, 401);

      if (parts.length === 2 && method === 'GET') {
        const notes = await db.getAiNotes(env, { activeOnly: url.searchParams.get('activeOnly') === 'true' });
        return jsonResponse(request, { notes });
      }

      if (parts.length === 2 && method === 'POST') {
        const { title, body, active, source } = await readJsonBody(request);
        if (!title || !body) return jsonResponse(request, { error: 'Title and body are required' }, 400);
        const note = await db.saveAiNote(env, { title, body, active, source });
        return jsonResponse(request, { success: true, note }, 201);
      }

      if (parts.length === 3 && method === 'PUT') {
        const updates = await readJsonBody(request);
        const updated = await db.updateAiNote(env, parts[2], updates);
        return jsonResponse(request, { success: true, note: updated });
      }

      if (parts.length === 3 && method === 'DELETE') {
        await db.deleteAiNote(env, parts[2]);
        return jsonResponse(request, { success: true });
      }
    }

    return jsonResponse(request, { error: 'API endpoint not found' }, 404);
  } catch (err) {
    console.error('[CF-PAGES API ERROR]', err.stack || err.message);
    return jsonResponse(request, { error: err.message || 'Internal Server Error' }, err.status || 500);
  }
}
