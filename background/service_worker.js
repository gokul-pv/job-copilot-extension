/**
 * JobCopilot Service Worker — The Orchestration Brain
 * Routes all messages, calls Gemini API, manages state.
 * ES Module: imports from lib/
 */

import { redactPII } from '../lib/pii_redactor.js';
import { getEmbedding, cosineSimilarity, chunkText, findTopMatches } from '../lib/embeddings.js';
import { parseGitHubProfile, summarizeGitHubForPrompt } from '../lib/github_parser.js';
import { saveSnapshot, updateSnapshot, getAllSnapshots, getSnapshot, deleteSnapshot, getStats, exportAllAsJSON, exportAllAsCSV } from '../lib/indexeddb.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-2.5-flash';

// ─── Message Router ────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch(err => {
      console.error('[JobCopilot SW] Error handling', message.type, err);
      sendResponse({ error: err.message || 'Unknown error' });
    });
  return true; // Keep channel open for async response
});

async function handleMessage(message, sender) {
  const { type, payload } = message;

  switch (type) {
    case 'JD_EXTRACTED': return handleJDExtracted(payload, sender);
    case 'ANALYZE_JOB': return handleAnalyzeJob(payload);
    case 'SMART_PASTE': return handleSmartPaste(payload);
    case 'PARSE_GITHUB': return handleParseGitHub(payload);
    case 'EXTRACT_RESUME': return handleExtractResume(payload);
    case 'SAVE_SNAPSHOT': return handleSaveSnapshot(payload);
    case 'UPDATE_SNAPSHOT': return updateSnapshot(payload.id, payload.updates);
    case 'DELETE_SNAPSHOT': return deleteSnapshot(payload.id);
    case 'GET_VAULT_STATS': return getStats();
    case 'GET_VAULT_ALL': return getAllSnapshots();
    case 'GET_SNAPSHOT': return getSnapshot(payload.id);
    case 'EXPORT_JSON': return { data: await exportAllAsJSON() };
    case 'EXPORT_CSV': return { data: await exportAllAsCSV() };
    case 'GET_CURRENT_JD': return getCurrentJD(sender);
    case 'GET_ANALYSIS': return getAnalysis(payload);
    case 'SEARCH_COMPANY': return handleCompanySearch(payload);
    case 'GET_SETTINGS': return getSettings();
    case 'SAVE_SETTINGS': return saveSettings(payload);
    case 'GET_PROFILE': return getProfile();
    case 'CLEAR_PROFILE_FIELD': return clearProfileField(payload.field);
    default:
      throw new Error(`Unknown message type: ${type}`);
  }
}

// ─── JD Extraction ────────────────────────────────────────────────────────────

async function handleJDExtracted(jdData, sender) {
  const tabId = sender.tab?.id;
  if (!tabId) return { success: false };

  // Store JD keyed by tab ID
  await chrome.storage.local.set({
    [`jd_${tabId}`]: {
      ...jdData,
      extractedAt: new Date().toISOString(),
      tabId
    }
  });

  // Auto-analyze if enabled
  const settings = await getSettings();
  if (settings.autoAnalyze) {
    handleAnalyzeJob({ tabId }).catch(err =>
      console.warn('[JobCopilot] Auto-analyze failed:', err.message)
    );
  }

  return { success: true };
}

async function getCurrentJD(sender) {
  // Priority: sender's tab, then active tab
  let tabId = sender.tab?.id;
  if (!tabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
  }
  if (!tabId) return null;

  const result = await chrome.storage.local.get(`jd_${tabId}`);
  return result[`jd_${tabId}`] || null;
}

async function getAnalysis(payload) {
  const tabId = payload?.tabId;
  if (!tabId) {
    const result = await chrome.storage.local.get('latestAnalysis');
    return result.latestAnalysis || null;
  }
  const result = await chrome.storage.local.get(`analysis_${tabId}`);
  return result[`analysis_${tabId}`] || null;
}

// ─── Full Analysis Workflow ────────────────────────────────────────────────────

async function handleAnalyzeJob({ tabId, jdData: incomingJD } = {}) {
  // Get active tab if no tabId provided
  if (!tabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
  }

  // Get JD data
  let jdData = incomingJD;
  if (!jdData && tabId) {
    const result = await chrome.storage.local.get(`jd_${tabId}`);
    jdData = result[`jd_${tabId}`];
  }
  if (!jdData) throw new Error('No job description found. Navigate to a job posting first.');

  const settings = await getSettings();
  if (!settings.geminiKey) {
    throw new Error('Gemini API key not configured. Please open Settings (⚙️).');
  }

  const profile = await getProfile();
  if (!profile.resumeText) {
    throw new Error('Resume not uploaded. Please open Settings to upload your resume PDF.');
  }

  await setAnalysisStatus(tabId, { status: 'analyzing', progress: 5, message: 'Preparing profile...' });

  try {
    // Step 1: Redact PII before sending to API
    const { redacted: redactedResume, redactionMap } = redactPII(profile.resumeText);
    await setAnalysisStatus(tabId, { status: 'analyzing', progress: 15, message: 'Running semantic matching...' });

    // Step 2: Semantic embedding matches (optional - gracefully skip on error)
    let semanticMatches = [];
    try {
      const jdDesc = jdData.description || '';
      const jdChunks = chunkText(jdDesc, 300, 40).slice(0, 5);
      const resumeChunks = chunkText(redactedResume, 300, 40).slice(0, 8);

      if (jdChunks.length > 0 && resumeChunks.length > 0) {
        const embeddingModel = settings.embeddingModel || 'text-embedding-005';
        semanticMatches = await findTopMatches(jdChunks, resumeChunks, settings.geminiKey, 5, embeddingModel);
      }
    } catch (embedErr) {
      console.warn('[JobCopilot] Embedding step skipped:', embedErr.message);
    }
    await setAnalysisStatus(tabId, { status: 'analyzing', progress: 45, message: 'Analyzing fit with AI...' });

    // Step 3: GitHub context
    const githubSummary = profile.githubData
      ? summarizeGitHubForPrompt(profile.githubData)
      : '';

    // Step 4: Optional company web search results
    let companyNewsContext = '';
    if (settings.serpApiKey && jdData.company) {
      const searchResult = await handleCompanySearch({
        company: jdData.company,
        serpApiKey: settings.serpApiKey
      });
      if (searchResult.results?.length > 0) {
        companyNewsContext = '\n**Recent Company News:**\n' +
          searchResult.results.map(r => `- ${r.title}: ${r.snippet}`).join('\n');
      }
    }

    await setAnalysisStatus(tabId, { status: 'analyzing', progress: 55, message: 'Generating strategic report...' });

    // Step 5: Main Gemini analysis
    const prompt = buildAnalysisPrompt({
      jdData,
      resumeText: redactedResume,
      githubSummary,
      preferences: profile.preferences || '',
      semanticMatches,
      companyNewsContext
    });

    const rawResponse = await callGemini(prompt, settings.geminiKey, settings.model || DEFAULT_MODEL);
    await setAnalysisStatus(tabId, { status: 'analyzing', progress: 90, message: 'Finalizing report...' });

    // Step 6: Parse JSON
    let parsed;
    try {
      // Try to extract JSON from response (handles markdown code blocks)
      const jsonMatch = rawResponse.match(/```json\s*([\s\S]*?)\s*```/) ||
        rawResponse.match(/```\s*([\s\S]*?)\s*```/);
      const jsonStr = jsonMatch ? jsonMatch[1] : rawResponse.trim();
      parsed = JSON.parse(jsonStr);
    } catch (parseErr) {
      console.error('[JobCopilot] JSON parse failed. Raw:', rawResponse.slice(0, 500));
      throw new Error('AI response could not be parsed. Please try again.');
    }

    // Step 7: Augment with pre-computed semantic data
    parsed.semanticMatches = semanticMatches.slice(0, 3).map(m => ({
      jdChunk: m.jdChunk.slice(0, 120),
      resumeChunk: m.resumeChunk.slice(0, 120),
      similarityPct: Math.round(m.similarity * 100)
    }));
    parsed.analyzedAt = new Date().toISOString();
    parsed.jobInfo = {
      title: jdData.title,
      company: jdData.company,
      location: jdData.location,
      salary: jdData.salary,
      platform: jdData.platform,
      url: jdData.applyUrl
    };

    // Step 8: Persist analysis result
    await setAnalysisStatus(tabId, { status: 'done', result: parsed, progress: 100, message: 'Analysis complete' });

    return { success: true, result: parsed };

  } catch (error) {
    await setAnalysisStatus(tabId, { status: 'error', error: error.message, progress: 0 });
    throw error;
  }
}

// ─── Smart Paste ──────────────────────────────────────────────────────────────

async function handleSmartPaste({ question, company, jobTitle, aboutCompany, context }) {
  const settings = await getSettings();
  const profile = await getProfile();

  if (!settings.geminiKey) throw new Error('Gemini API key not configured');
  if (!profile.resumeText) throw new Error('Resume not uploaded');

  const { redacted: redactedResume } = redactPII(profile.resumeText);

  const prompt = `You are a professional career coach helping a candidate write a compelling job application answer.

**Candidate Profile Summary:**
${redactedResume.slice(0, 2500)}

**Career Preferences:**
${profile.preferences || 'Not specified'}

**Target Company:** ${company || 'Not specified'}
**Target Role:** ${jobTitle || 'Not specified'}
**About the Company:** ${(aboutCompany || '').slice(0, 600)}
${context ? `\n**Additional Context:** ${context}` : ''}

**Application Question to Answer:**
"${question}"

Write a compelling, authentic answer (150-250 words) that:
1. Opens with a genuine, specific connection to the company's mission or technology
2. Weaves in 1-2 concrete achievements from the candidate's background that directly relate
3. Connects the candidate's long-term goals to what this specific role offers
4. Ends with a forward-looking, confident statement

RULES:
- Write the answer DIRECTLY — no preamble like "Here's an answer:" 
- Sound natural and personal, not corporate/generic
- Reference specific details from the company/role provided
- Keep it under 250 words`;

  const answer = await callGemini(prompt, settings.geminiKey, settings.model || DEFAULT_MODEL);
  return { success: true, answer: answer.trim() };
}

// ─── GitHub Parser ────────────────────────────────────────────────────────────

async function handleParseGitHub({ url, token }) {
  const data = await parseGitHubProfile(url, token || null);

  const existing = await getProfile();
  await chrome.storage.local.set({
    profile: { ...existing, githubData: data, githubUrl: url }
  });

  return { success: true, data };
}

// ─── Resume Extraction ────────────────────────────────────────────────────────

async function handleExtractResume({ pdfBase64 }) {
  const settings = await getSettings();

  // ── Validate key ──────────────────────────────────────────────────────────
  if (!settings.geminiKey) {
    throw new Error('Gemini API key not configured. Go to Settings → API Keys.');
  }

  // ── Choose model — PDF multimodal needs a vision-capable model ───────────
  // gemini-2.5-flash / 2.0-flash both support inline PDF; use user's pick.
  const PDF_MODELS_PRIORITY = [
    settings.model || DEFAULT_MODEL,  // user's preferred model first
    'gemini-2.0-flash',               // stable fallback
    'gemini-1.5-flash'                // last resort
  ];
  // Deduplicate while preserving order
  const modelsToTry = [...new Set(PDF_MODELS_PRIORITY)];

  const prompt = `Extract and structure this resume. Return ONLY a valid JSON object with this exact structure (no markdown, no explanations):
{
  "name": "Full Name",
  "currentTitle": "Current/Most Recent Job Title",
  "location": "City, Country",
  "summary": "Professional summary or objective",
  "experience": [
    {
      "title": "Job Title",
      "company": "Company Name",
      "location": "City",
      "startDate": "Mon Year",
      "endDate": "Mon Year or Present",
      "bullets": ["Achievement bullet 1", "Achievement bullet 2"]
    }
  ],
  "education": [
    {
      "degree": "Degree Name",
      "field": "Field of Study",
      "institution": "University Name",
      "startDate": "Year",
      "endDate": "Year",
      "details": "GPA, honors, thesis title if present"
    }
  ],
  "skills": {
    "technical": ["skill1", "skill2"],
    "frameworks": ["framework1"],
    "tools": ["tool1"],
    "languages": ["Python", "JavaScript"],
    "soft": ["Leadership", "Communication"]
  },
  "projects": [
    {
      "name": "Project Name",
      "description": "What it does and impact",
      "technologies": ["tech1", "tech2"],
      "link": "url or null"
    }
  ],
  "publications": [{"title": "", "venue": "", "year": ""}],
  "certifications": [{"name": "", "issuer": "", "year": ""}],
  "fullText": "Complete resume text verbatim, used for semantic search"
}

IMPORTANT:
- Replace email, phone, address with [REDACTED] for privacy
- Keep all technical details, metrics, and achievements intact
- fullText should be the complete resume text for embedding`;

  // ── Try each model in priority order ─────────────────────────────────────
  let lastError = null;
  for (const model of modelsToTry) {
    console.log(`[JobCopilot] Trying PDF parse with model: ${model}`);
    try {
      const response = await fetch(
        `${GEMINI_BASE}/${model}:generateContent?key=${settings.geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: 'application/pdf', data: pdfBase64 } }
              ]
            }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 8192 }
          })
        }
      );

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        const msg = err.error?.message || response.statusText;
        const status = response.status;

        // 401 / 403 = API key problem — no point retrying other models
        if (status === 401 || status === 403) {
          throw new Error(
            `Invalid Gemini API key (HTTP ${status}). ` +
            `Go to Settings → API Keys, verify your key at https://aistudio.google.com/app/apikey, ` +
            `then click "Test Connection" before uploading your resume.`
          );
        }
        // 404 = model not found — try next
        if (status === 404) {
          console.warn(`[JobCopilot] Model "${model}" not available (404), trying next…`);
          lastError = new Error(`Model "${model}" not available: ${msg}`);
          continue;
        }
        // 429 = rate limit — tell user
        if (status === 429) {
          throw new Error('Gemini rate limit reached. Wait a moment and try again.');
        }
        // Other error — try next model
        lastError = new Error(`Resume parsing failed with ${model}: ${msg}`);
        console.warn(`[JobCopilot]`, lastError.message);
        continue;
      }

      // ── Success ─────────────────────────────────────────────────────────
      const data = await response.json();
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      console.log(`[JobCopilot] PDF parsed successfully with model: ${model}`);

      let resumeData;
      try {
        const jsonMatch = rawText.match(/```json\s*([\s\S]*?)\s*```/) || rawText.match(/\{[\s\S]*\}/);
        const jsonStr = jsonMatch ? (jsonMatch[1] || jsonMatch[0]) : rawText;
        resumeData = JSON.parse(jsonStr);
      } catch {
        resumeData = { fullText: rawText, parseError: true };
      }

      // Store — do NOT store the raw PDF base64 (privacy + storage)
      const existing = await getProfile();
      await chrome.storage.local.set({
        profile: {
          ...existing,
          resumeData,
          resumeText: resumeData.fullText || rawText,
          resumeParsedAt: new Date().toISOString(),
          resumeName: resumeData.name || 'Unknown',
          resumeModelUsed: model
        }
      });

      return { success: true, data: resumeData };

    } catch (err) {
      // Re-throw hard errors immediately (invalid key, rate limit)
      if (err.message.includes('Invalid Gemini API key') || err.message.includes('rate limit')) {
        throw err;
      }
      lastError = err;
      console.warn(`[JobCopilot] Model "${model}" failed:`, err.message);
    }
  }

  // All models tried and failed
  throw new Error(
    lastError?.message ||
    'Resume parsing failed. Check your API key in Settings and try again.'
  );
}


// ─── Snapshot ─────────────────────────────────────────────────────────────────

async function handleSaveSnapshot(payload) {
  const id = await saveSnapshot(payload);
  return { success: true, id };
}

// ─── Company Web Search (Optional) ────────────────────────────────────────────

async function handleCompanySearch({ company, serpApiKey }) {
  if (!serpApiKey || !company) return { success: false, results: [] };

  try {
    const query = encodeURIComponent(`${company} engineering tech blog 2024 2025`);
    const url = `https://serpapi.com/search.json?q=${query}&api_key=${serpApiKey}&num=3&tbm=nws`;
    const res = await fetch(url);

    if (!res.ok) return { success: false, results: [], error: `SerpAPI ${res.status}` };

    const data = await res.json();
    const results = (data.news_results || data.organic_results || [])
      .slice(0, 3)
      .map(r => ({
        title: r.title,
        snippet: r.snippet || r.description || '',
        link: r.link || r.url || ''
      }));

    return { success: true, results };
  } catch (err) {
    return { success: false, results: [], error: err.message };
  }
}

// ─── Gemini API Call ──────────────────────────────────────────────────────────

async function callGemini(prompt, apiKey, model = DEFAULT_MODEL) {
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${apiKey}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 8192,
        topP: 0.95
      },
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
      ]
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    const msg = err.error?.message || response.statusText;
    if (response.status === 400) throw new Error(`Invalid request to Gemini: ${msg}`);
    if (response.status === 403) throw new Error('Invalid Gemini API key. Check Settings.');
    if (response.status === 429) throw new Error('Gemini rate limit hit. Please wait a moment and retry.');
    throw new Error(`Gemini API error (${response.status}): ${msg}`);
  }

  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty response from Gemini. Try again.');
  return text;
}

// ─── Analysis Prompt ──────────────────────────────────────────────────────────

function buildAnalysisPrompt({ jdData, resumeText, githubSummary, preferences, semanticMatches, companyNewsContext }) {
  const matchContext = semanticMatches.length > 0
    ? `\n**Pre-computed Semantic Embedding Matches (top ${semanticMatches.length}):**\n` +
    semanticMatches.map(m =>
      `• JD fragment: "${m.jdChunk.slice(0, 80)}..." ↔ Resume fragment: "${m.resumeChunk.slice(0, 80)}..." | Similarity: ${Math.round(m.similarity * 100)}%`
    ).join('\n')
    : '';

  return `You are a senior career strategist AI with deep expertise in tech hiring. Analyze this candidate's fit for the role and return ONLY a valid JSON object — no markdown, no preamble, no explanation.

═══════════════════════════════
JOB POSTING
═══════════════════════════════
Title: ${jdData.title || 'N/A'}
Company: ${jdData.company || 'N/A'}
Location: ${jdData.location || 'N/A'}
Salary: ${jdData.salary || 'Not specified'}
Platform: ${jdData.platform || 'N/A'}
URL: ${jdData.applyUrl || 'N/A'}

Job Description:
${(jdData.description || '').slice(0, 3500)}

About the Company:
${(jdData.aboutCompany || '').slice(0, 800)}
${companyNewsContext || ''}

═══════════════════════════════
CANDIDATE PROFILE
═══════════════════════════════
${resumeText.slice(0, 3500)}

GitHub Projects:
${githubSummary || 'Not provided'}

Candidate Preferences / Job Criteria:
${preferences || 'Not specified'}
${matchContext}

═══════════════════════════════
INSTRUCTIONS
═══════════════════════════════
Return ONLY this JSON structure (fill all fields, no placeholders):
{
  "score": <integer 0-100, holistic fit score>,
  "scoreBreakdown": {
    "technicalSkills": <0-100>,
    "experienceDepth": <0-100>,
    "educationFit": <0-100>,
    "locationFit": <0-100>,
    "cultureFit": <0-100>
  },
  "scoreExplanation": "<2-3 sentence explanation of the overall score, citing specific evidence>",
  "matches": [
    {
      "candidateStrength": "<specific thing the candidate has — quote from their profile>",
      "jdRequirement": "<precise requirement from the JD>",
      "matchStrength": <60-100>,
      "explanation": "<why this is a strong match, be specific>"
    }
  ],
  "gaps": [
    {
      "jdRequirement": "<what the JD requires that candidate clearly lacks>",
      "severity": "high|medium|low",
      "suggestion": "<concrete, actionable step to address this gap>",
      "learnUrl": "<URL of best free resource to learn this, or null>"
    }
  ],
  "tailoredBullets": [
    {
      "original": "<verbatim existing resume bullet or achievement>",
      "tailored": "<rewritten version hyper-targeted to this JD — include the company name, JD keywords, quantified metric>",
      "reasoning": "<why this version resonates better with THIS role>"
    }
  ],
  "interviewQuestions": [
    {
      "question": "<specific, expert-level question to ask the interviewer>",
      "researchBasis": "<what you read in the JD/company info that prompted this question>",
      "whyItImpresses": "<what asking this signals about the candidate>"
    }
  ],
  "companyInsight": "<1-2 sentence insight about the company's technical direction, culture, or challenges based on JD>",
  "applicationTip": "<single most impactful tip to make this specific application stand out>"
}

RULES:
- Provide 3–5 matches, 2–4 gaps, exactly 3 tailored bullets, exactly 3 interview questions
- Tailored bullets MUST mention specifics from both the resume AND the JD
- Interview questions MUST reference specifics from the JD or company info
- Be honest: if the fit is poor, say so — don't inflate the score
- Score 90-100 only for near-perfect matches`;
}

// ─── Storage Helpers ──────────────────────────────────────────────────────────

async function getSettings() {
  const result = await chrome.storage.local.get('settings');
  return result.settings || {};
}

async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
  return { success: true };
}

async function getProfile() {
  const result = await chrome.storage.local.get('profile');
  return result.profile || {};
}

async function clearProfileField(field) {
  const existing = await getProfile();
  delete existing[field];
  await chrome.storage.local.set({ profile: existing });
  return { success: true };
}

async function setAnalysisStatus(tabId, statusData) {
  const payload = { ...statusData, updatedAt: new Date().toISOString() };
  const updates = { latestAnalysis: { tabId, ...payload } };
  if (tabId) updates[`analysis_${tabId}`] = payload;
  await chrome.storage.local.set(updates);
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    // Open settings on first install
    chrome.tabs.create({ url: chrome.runtime.getURL('settings/settings.html') });
  }
});

// Keep service worker alive hint for long operations
chrome.runtime.onConnect.addListener(() => { });
