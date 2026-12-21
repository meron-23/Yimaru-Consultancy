import { askGemini, extractWithGemini, htmlToText } from '../../server/ai/prompt.js';
import { buildKnowledge } from '../../server/ai/knowledge_core.js';
import { KNOWLEDGE as BUNDLED_KNOWLEDGE } from '../../server/ai/knowledge.js';
import { db } from './db.js';

const CONTACT = {
  tg: 'https://t.me/+251946396655',
  wa: 'https://wa.me/251946396655',
  phone: '+251946396655',
  email: 'yimaruacademy@gmail.com'
};

// Best-effort per-isolate rate limiter: 20 messages per 10 minutes per IP
const hits = new Map();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 10 * 60 * 1000;

function checkRateLimit(ip) {
  const now = Date.now();
  const valid = (hits.get(ip) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (valid.length >= RATE_LIMIT) return false;
  valid.push(now);
  hits.set(ip, valid);
  return true;
}

let knowledgeCache = { at: 0, text: null };
const CACHE_TTL_MS = 10 * 60 * 1000;

export async function getKnowledgeText(env, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && knowledgeCache.text && now - knowledgeCache.at < CACHE_TTL_MS) {
    return knowledgeCache.text;
  }

  try {
    const [countries, scholarships, siteContentList, notes] = await Promise.all([
      db.getCountries(env, { publishedOnly: true }),
      db.getScholarships(env, { publishedOnly: true }),
      db.getSiteContent(env),
      db.getAiNotes(env, { activeOnly: true })
    ]);

    const content = {};
    (siteContentList || []).forEach(r => {
      content[r.key] = r.value;
    });

    const settings = content.settings || {};
    const contact = {
      tg: settings.telegram || CONTACT.tg,
      wa: settings.whatsapp || CONTACT.wa,
      phone: settings.phone || CONTACT.phone,
      email: settings.email || CONTACT.email
    };

    const text = buildKnowledge({
      countries: (countries || []).map(c => c.data || c),
      scholarships: (scholarships || []).map(s => s.data || s),
      content,
      notes: notes || [],
      contact
    });

    knowledgeCache = { at: now, text: text || BUNDLED_KNOWLEDGE };
    return knowledgeCache.text;
  } catch (err) {
    console.warn('[AI CHAT] Failed to build dynamic knowledge, falling back to bundled:', err.message);
    return knowledgeCache.text || BUNDLED_KNOWLEDGE;
  }
}

export async function handleChatRequest(env, { ip, lang, messages, profile, session, page }) {
  if (ip && !checkRateLimit(ip)) {
    return { error: 'busy', status: 429 };
  }

  const apiKey = (env.GEMINI_API_KEY || env.GEMINI_KEY || env.VITE_GEMINI_KEY || '').trim();
  const model = (env.GEMINI_MODEL || 'gemini-flash-latest').trim();
  const language = ['en', 'am', 'om', 'ti'].includes(lang) ? lang : 'en';

  const knowledge = await getKnowledgeText(env);
  let reply = null;
  let errorStatus = 'ok';

  if (!apiKey) {
    reply = language === 'am'
      ? 'ሰላም! ረዳታችን በቅርቡ ይዘጋጃል። እባክዎ በቴሌግራም (' + CONTACT.tg + ') አማካሪ ያነጋግሩ።'
      : language === 'om'
        ? "Akkam! Gargaaraan keenya yeroo dhiyootti ni qophaa'a. Maaloo Telegram irratti (" + CONTACT.tg + ") gorsaa qunnami."
        : language === 'ti'
          ? 'ሰላም! ሓጋዚና ቀረባ ግዜ ክዳሎ እዩ። በጃኻ ብቴሌግራም (' + CONTACT.tg + ') ኣማኻሪ ተወከስ።'
          : 'Hi! Our AI assistant is currently being updated. Please connect with an advisor on Telegram (' + CONTACT.tg + ') or WhatsApp (' + CONTACT.wa + ').';
    errorStatus = 'offline';
  } else {
    try {
      const res = await askGemini({
        key: apiKey,
        model,
        knowledge,
        lang: language,
        profile: profile || '',
        messages: messages || [],
        contact: CONTACT
      });
      reply = res.reply;
    } catch (err) {
      console.error('[AI CHAT] Gemini API error:', err.message);
      errorStatus = err.status === 429 ? 'busy' : 'failed';
    }
  }

  const handoff = reply ? /Telegram|WhatsApp|advisor|አማካሪ|gorsaa|ኣማኻሪ/i.test(reply) : false;
  const lastUserMsg = (messages || []).filter(m => m.role === 'user').slice(-1)[0];
  const question = lastUserMsg ? String(lastUserMsg.text || '') : 'Hello';

  await db.saveChatLog(env, {
    session: session || 'anon',
    lang: language,
    question: question.slice(0, 1000),
    answer: (reply || '').slice(0, 4000),
    model,
    status: errorStatus === 'offline' ? 'failed' : errorStatus,
    handoff,
    flagged: false,
    reviewed: false,
    page: page || '/'
  });

  if (errorStatus === 'busy') return { error: 'busy', status: 429 };
  if (!reply && errorStatus === 'failed') return { error: 'failed', status: 500 };

  return { reply };
}

export async function handleExtractRequest(env, { mode, text, url }) {
  const apiKey = (env.GEMINI_API_KEY || env.GEMINI_KEY || env.VITE_GEMINI_KEY || '').trim();
  const model = (env.GEMINI_EXTRACT_MODEL || env.GEMINI_MODEL || 'gemini-flash-latest').trim();

  let rawText = typeof text === 'string' ? text : '';
  if (!rawText && typeof url === 'string' && /^https?:\/\//.test(url)) {
    assertSafePublicUrl(url);
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (YimaruContentStudio)', Accept: 'text/html,text/plain' },
      redirect: 'follow'
    });
    if (!r.ok) {
      throw new Error(`That page could not be opened (HTTP ${r.status}). Paste the text instead.`);
    }
    rawText = htmlToText((await r.text()).slice(0, 2000000));
    rawText = `Source URL: ${url}\n\n` + rawText;
  }

  if (rawText.trim().length < 80) {
    throw new Error('There is not enough text to work with.');
  }
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  return extractWithGemini({ key: apiKey, model, mode: mode || 'auto', text: rawText });
}

export function assertSafePublicUrl(urlStr) {
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error('Invalid URL format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted');
  }
  const hostname = parsed.hostname.toLowerCase();
  const blocked = ['localhost', '127.0.0.1', '0.0.0.0', '169.254.169.254', 'metadata.google.internal', '::1', '[::1]'];
  if (
    blocked.includes(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(hostname)
  ) {
    throw new Error('Access to private or local network resources is forbidden');
  }
  return parsed;
}

export async function extractTextFromUrlEdge(urlStr) {
  assertSafePublicUrl(urlStr);
  const res = await fetch(urlStr, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) YimaruBot/1.0',
      Accept: 'text/html,application/xhtml+xml,text/plain'
    },
    redirect: 'follow'
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch URL. HTTP status: ${res.status}`);
  }
  const html = (await res.text()).slice(0, 5 * 1024 * 1024);
  const cleanText = htmlToText(html);
  if (cleanText.length < 50) {
    throw new Error('Fetched web page does not contain sufficient textual content.');
  }
  const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
  return {
    text: cleanText,
    source_url: urlStr,
    title: titleMatch?.[1] || ''
  };
}

export function detectContentType(text) {
  const lower = text.toLowerCase();
  const scholarshipKeywords = [
    'scholarship', 'bursary', 'fellowship', 'grant', 'stipend',
    'fully funded', 'partial funding', 'tuition waiver', 'eligibility criteria',
    'application window', 'how to apply', 'mastercard foundation', 'chevening',
    'daad', 'erasmus', 'stipendium', 'turkiye burslari', 'iccr', 'gks', 'fulbright'
  ];
  const countryKeywords = [
    'study in', 'cost of living', 'tuition fees in', 'student visa', 'visa requirement',
    'blocked account', 'post-graduation work permit', 'provincial attestation',
    'work rights', 'universities in', 'destination', 'climate', 'living costs'
  ];

  let schScore = 0;
  for (const kw of scholarshipKeywords) if (lower.includes(kw)) schScore += 2;
  let ctryScore = 0;
  for (const kw of countryKeywords) if (lower.includes(kw)) ctryScore += 2;

  if (schScore > ctryScore) return { type: 'scholarship', confidence: Math.min(0.95, 0.5 + schScore / 20) };
  if (ctryScore > schScore) return { type: 'country', confidence: Math.min(0.95, 0.5 + ctryScore / 20) };
  return { type: 'unknown', confidence: 0.3 };
}

function ensureMultiLang(val, defaultEn = 'Information') {
  if (Array.isArray(val) && val.length === 4) return val;
  if (Array.isArray(val) && val.length > 0) {
    const en = val[0] || defaultEn;
    return [en, val[1] || `${en} (አማርኛ)`, val[2] || `${en} (Afaan Oromoo)`, val[3] || `${en} (ትግርኛ)`];
  }
  const en = typeof val === 'string' && val ? val : defaultEn;
  return [en, `${en} (አማርኛ)`, `${en} (Afaan Oromoo)`, `${en} (ትግርኛ)`];
}

function fallbackExtractor(text, type) {
  const firstLine = (text.split('\n').map(l => l.trim()).filter(Boolean)[0] || 'New Entry').slice(0, 45);
  const slug = firstLine.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
  if (type === 'country') {
    return {
      id: slug || 'new-country',
      f: (slug || 'eu').slice(0, 2),
      reg: 'eu',
      code: (slug || 'XYZ').slice(0, 3).toUpperCase(),
      name: ensureMultiLang(firstLine),
      tag: ensureMultiLang(`Study abroad opportunities in ${firstLine}`),
      tu: 'Varies',
      li: 'Varies',
      en: 'IELTS 6.0',
      wk: ensureMultiLang('Part-time work allowed during studies'),
      desc: ensureMultiLang(`${firstLine} offers accredited programs for international students.`),
      facts: { tu: 'Varies', li: 'Varies', in: 'September · February', pr: '4–8 weeks', la: 'English' },
      fields: ['Computer Science', 'Engineering', 'Business'],
      unis: ['National University'],
      visa: 'Student Visa',
      steps: ['Receive admission letter', 'Prepare financial proof', 'Apply for student visa'],
      work: ensureMultiLang('Part-time work during term and full-time during holidays.'),
      sch: [],
      tips: [ensureMultiLang('Apply early to secure housing and visa appointments.')],
      min: { ielts: 6.0, budget: 8000 },
      geo: [20.0, 50.0]
    };
  }
  return {
    id: slug || 'new-scholarship',
    name: firstLine,
    fl: ['eu'],
    code: 'MULTI',
    lv: ['ma'],
    cov: text.toLowerCase().includes('full') ? 'full' : 'part',
    mo: [10, 11, 12, 1],
    inc: ['tuition', 'stipend'],
    covers: ensureMultiLang('Tuition coverage and living allowance'),
    win: ensureMultiLang('Annually October to January'),
    who: [ensureMultiLang('Strong academic standing and English proficiency')],
    note: ensureMultiLang('Submit applications well before the deadline.'),
    url: (text.match(/(https?:\/\/[^\s"'<>]+)/i) || [])[1] || ''
  };
}

export async function processWithAIEdge(env, { text, contentType, sourceUrl = '', filename = '' }) {
  if (!text || text.trim().length < 20) {
    throw new Error('Source text is too short or empty for analysis.');
  }

  let determinedType = contentType;
  if (!determinedType || determinedType === 'auto') {
    const det = detectContentType(text);
    determinedType = det.type !== 'unknown' ? det.type : 'scholarship';
  }

  const geminiKey = (env.GEMINI_API_KEY || env.GEMINI_KEY || '').trim();
  const model = (env.GEMINI_EXTRACT_MODEL || env.GEMINI_MODEL || 'gemini-flash-latest').trim();
  let rawResult = null;
  let providerUsed = 'heuristic_fallback';

  if (geminiKey) {
    try {
      rawResult = await extractWithGemini({ key: geminiKey, model, mode: determinedType, text });
      providerUsed = 'gemini';
    } catch (err) {
      console.warn('[AI] Gemini extraction failed, checking fallback:', err.message);
    }
  }

  if (!rawResult) {
    rawResult = fallbackExtractor(text, determinedType);
  }

  const missingFields = Array.isArray(rawResult.missing) ? rawResult.missing : [];
  if (determinedType === 'country') {
    rawResult.id = rawResult.id || 'country-' + Date.now();
    rawResult.name = ensureMultiLang(rawResult.name, rawResult.id);
    rawResult.tag = ensureMultiLang(rawResult.tag, 'Study abroad destination');
    rawResult.wk = ensureMultiLang(rawResult.wk, '20 hrs/week');
    rawResult.desc = ensureMultiLang(rawResult.desc, 'Accredited destination');
    rawResult.work = ensureMultiLang(rawResult.work, 'Part-time work allowed');
  } else {
    rawResult.id = rawResult.id || 'sch-' + Date.now();
    rawResult.covers = ensureMultiLang(rawResult.covers, 'Tuition and stipend');
    rawResult.win = ensureMultiLang(rawResult.win, 'Check official deadline');
    rawResult.note = ensureMultiLang(rawResult.note, 'Apply early');
  }

  return {
    contentType: determinedType,
    data: rawResult,
    missingFields,
    sourceMetadata: {
      provider: providerUsed,
      sourceUrl: sourceUrl || rawResult.url || '',
      filename: filename || '',
      extractedAt: new Date().toISOString(),
      characterCount: text.length
    }
  };
}

export async function regenerateTranslationEdge(env, { field, lang, textEn, context = '' }) {
  const langNames = {
    am: 'Amharic (አማርኛ)',
    om: 'Afaan Oromo (Afaan Oromoo)',
    ti: 'Tigrinya (ትግርኛ)',
    en: 'English'
  };
  const targetLang = langNames[lang] || lang;
  const geminiKey = (env.GEMINI_API_KEY || env.GEMINI_KEY || '').trim();
  const model = (env.GEMINI_MODEL || 'gemini-flash-latest').trim();

  if (geminiKey) {
    const prompt = `You are a professional Ethiopian translator.\nTranslate the following English educational consulting text into ${targetLang}.\nContext: ${context || 'Study abroad guidance for Ethiopian students'}.\nField: ${field}\n\nEnglish source:\n"${textEn}"\n\nProvide ONLY the translation string.`;
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
    });
    if (res.ok) {
      const json = await res.json();
      const tr = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (tr) return tr;
    }
  }

  if (lang === 'am') return `${textEn} (አማርኛ ትርጉም)`;
  if (lang === 'om') return `${textEn} (Hiikkaa Afaan Oromoo)`;
  if (lang === 'ti') return `${textEn} (ትርጉም ብትግርኛ)`;
  return textEn;
}
