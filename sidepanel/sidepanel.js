/* ─── JobCopilot Side Panel Logic ─────────────────────────────────────── */
'use strict';

// ─── Utilities ──────────────────────────────────────────────────────────────

function sendMsg(type, payload) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type, payload }, response => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(response);
    });
  });
}

function el(id) { return document.getElementById(id); }

function show(id)   { const e = el(id); if (e) e.style.display = ''; }
function hide(id)   { const e = el(id); if (e) e.style.display = 'none'; }
function showFlex(id) { const e = el(id); if (e) e.style.display = 'flex'; }

function clearEl(id) { const e = el(id); if (e) e.innerHTML = ''; }

function copyToClipboard(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    const orig = btn.textContent;
    btn.textContent = '✅ Copied!';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = orig; btn.classList.remove('copied'); }, 2000);
  });
}

// ─── State Management ───────────────────────────────────────────────────────

let currentTabId = null;
let currentJD    = null;
let analysisData = null;

// ─── UI State Switcher ──────────────────────────────────────────────────────

const STATES = ['emptyState', 'setupCard', 'analyzingState', 'mainContent', 'errorState'];

function showState(state) {
  STATES.forEach(s => {
    const e = el(s);
    if (e) e.style.display = s === state ? (s === 'mainContent' ? 'block' : 'flex') : 'none';
  });
}

// ─── Tab System ─────────────────────────────────────────────────────────────

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    const tab = el(`tab-${btn.dataset.tab}`);
    if (tab) tab.classList.add('active');
  });
});

// ─── Score Gauge Renderer ───────────────────────────────────────────────────

function renderScoreGauge(score) {
  const circumference = 2 * Math.PI * 42; // r=42 → ~264
  const fraction = Math.max(0, Math.min(100, score)) / 100;
  const dashArray = fraction * circumference;

  const fill = el('gaugeFill');
  if (!fill) return;

  // Pick colour by score
  let color;
  if (score >= 80) color = '#10B981';
  else if (score >= 60) color = '#F59E0B';
  else color = '#F43F5E';

  fill.setAttribute('stroke', color);
  fill.style.transition = 'stroke-dasharray 1.2s cubic-bezier(0.34,1.56,0.64,1)';

  // Animate after a frame
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      fill.setAttribute('stroke-dasharray', `${dashArray} ${circumference}`);
    });
  });

  const scoreEl = el('scoreNum');
  if (scoreEl) {
    scoreEl.textContent = score;
    scoreEl.style.color = color;
  }
}

// ─── Render Functions ────────────────────────────────────────────────────────

function renderScoreBreakdown(breakdown) {
  const container = el('scoreBreakdown');
  if (!container || !breakdown) return;

  const labels = {
    technicalSkills:  'Technical',
    experienceDepth:  'Experience',
    educationFit:     'Education',
    locationFit:      'Location',
    cultureFit:       'Culture'
  };

  container.innerHTML = Object.entries(breakdown).map(([key, val]) => {
    const pct = Math.max(0, Math.min(100, val));
    let barColor = '#10B981';
    if (pct < 60) barColor = '#F43F5E';
    else if (pct < 80) barColor = '#F59E0B';

    return `<div class="breakdown-item">
      <span class="breakdown-label">${labels[key] || key}</span>
      <div class="breakdown-bar-wrap">
        <div class="breakdown-bar" style="width:${pct}%;background:${barColor}"></div>
      </div>
      <span class="breakdown-val">${pct}</span>
    </div>`;
  }).join('');
}

function renderMatches(matches) {
  const container = el('matchList');
  if (!container) return;
  container.innerHTML = '';

  (matches || []).forEach((m, i) => {
    const div = document.createElement('div');
    div.className = 'match-card';
    div.style.animationDelay = `${i * 0.05}s`;
    div.innerHTML = `
      <div class="match-card-header">
        <span class="match-strength">${m.matchStrength ?? '—'}%</span>
        <span class="match-jd-req">${escapeHTML(m.jdRequirement || '')}</span>
      </div>
      <div class="match-candidate">💼 ${escapeHTML(m.candidateStrength || '')}</div>
      <div class="match-explain">${escapeHTML(m.explanation || '')}</div>`;
    container.appendChild(div);
  });
}

function renderGaps(gaps) {
  const container = el('gapList');
  if (!container) return;
  container.innerHTML = '';

  (gaps || []).forEach((g, i) => {
    const sev = g.severity || 'low';
    const div = document.createElement('div');
    div.className = `gap-card ${sev}`;
    div.style.animationDelay = `${i * 0.05}s`;
    div.innerHTML = `
      <div class="gap-header">
        <span class="gap-req">${escapeHTML(g.jdRequirement || '')}</span>
        <span class="gap-severity ${sev}">${sev}</span>
      </div>
      <div class="gap-suggestion">💡 ${escapeHTML(g.suggestion || '')}</div>
      ${g.learnUrl ? `<a class="gap-learn" href="${escapeHTML(g.learnUrl)}" target="_blank" rel="noopener">📚 Learn this →</a>` : ''}`;
    container.appendChild(div);
  });
}

function renderSemanticMatches(semanticMatches) {
  const container = el('semanticList');
  if (!container) return;
  container.innerHTML = '';

  (semanticMatches || []).forEach(m => {
    const div = document.createElement('div');
    div.className = 'semantic-card';
    div.innerHTML = `
      <div class="semantic-row">
        <span class="semantic-tag">JD</span>
        <span class="semantic-text">"${escapeHTML((m.jdChunk || '').slice(0, 100))}…"</span>
      </div>
      <div class="semantic-row">
        <span class="semantic-tag">Resume</span>
        <span class="semantic-text">"${escapeHTML((m.resumeChunk || '').slice(0, 100))}…"</span>
      </div>
      <div class="semantic-score">🔬 Cosine similarity: ${m.similarityPct ?? '—'}%</div>`;
    container.appendChild(div);
  });
}

function renderBullets(bullets, company) {
  const container = el('bulletList');
  if (!container) return;
  container.innerHTML = '';

  const companyEl = el('bulletTargetCompany');
  if (companyEl && company) companyEl.textContent = company;

  (bullets || []).forEach((b, i) => {
    const div = document.createElement('div');
    div.className = 'bullet-card';
    div.style.animationDelay = `${i * 0.08}s`;
    div.innerHTML = `
      <div class="bullet-original">${escapeHTML(b.original || '(no original provided)')}</div>
      <div class="bullet-tailored">${escapeHTML(b.tailored || '')}</div>
      <div class="bullet-reasoning">💡 ${escapeHTML(b.reasoning || '')}</div>
      <div class="bullet-footer">
        <button class="copy-btn" data-text="${escapeAttr(b.tailored || '')}">📋 Copy</button>
      </div>`;
    container.appendChild(div);
  });

  // Bind copy buttons
  container.querySelectorAll('.copy-btn').forEach(btn => {
    btn.addEventListener('click', () => copyToClipboard(btn.dataset.text, btn));
  });
}

function renderInterviewQuestions(questions) {
  const container = el('questionList');
  if (!container) return;
  container.innerHTML = '';

  (questions || []).forEach((q, i) => {
    const div = document.createElement('div');
    div.className = 'question-card';
    div.style.animationDelay = `${i * 0.08}s`;
    div.innerHTML = `
      <div class="question-num">Question ${i + 1}</div>
      <div class="question-text">${escapeHTML(q.question || '')}</div>
      <div class="question-meta">
        <div class="question-meta-item">
          <span class="q-meta-icon">🔍</span>
          <span class="q-meta-text">${escapeHTML(q.researchBasis || q.context || '')}</span>
        </div>
        <div class="question-meta-item">
          <span class="q-meta-icon">⭐</span>
          <span class="q-meta-text">${escapeHTML(q.whyItImpresses || '')}</span>
        </div>
      </div>
      <div class="question-copy">
        <button class="copy-btn" data-text="${escapeAttr(q.question || '')}">📋 Copy question</button>
      </div>`;
    container.appendChild(div);
  });

  container.querySelectorAll('.copy-btn').forEach(btn => {
    btn.addEventListener('click', () => copyToClipboard(btn.dataset.text, btn));
  });
}

// ─── Full Result Renderer ───────────────────────────────────────────────────

function renderAnalysis(result) {
  if (!result) return;
  analysisData = result;

  showState('mainContent');

  // Score
  renderScoreGauge(result.score || 0);
  const explainEl = el('scoreExplain');
  if (explainEl) explainEl.textContent = result.scoreExplanation || '';
  renderScoreBreakdown(result.scoreBreakdown);

  // Tab 1: Fit
  renderMatches(result.matches);
  renderGaps(result.gaps);
  renderSemanticMatches(result.semanticMatches);

  const insightText = el('insightText');
  if (result.companyInsight && insightText) {
    insightText.textContent = result.companyInsight;
    show('insightCard');
  }

  // Tab 2: Bullets
  renderBullets(result.tailoredBullets, result.jobInfo?.company);
  const tipText = el('appTipText');
  if (result.applicationTip && tipText) {
    tipText.textContent = result.applicationTip;
    show('appTipCard');
  }

  // Tab 3: Interview Questions
  renderInterviewQuestions(result.interviewQuestions);

  // Show save button
  show('btnSave');

  // Keep bottom bar shown
  showFlex('bottomBar');
}

// ─── Init & Data Loading ────────────────────────────────────────────────────

async function loadCurrentState() {
  // Get active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id;

  // Check setup
  const [settings, profile] = await Promise.all([
    sendMsg('GET_SETTINGS'),
    sendMsg('GET_PROFILE')
  ]);

  if (!settings?.geminiKey) {
    el('setupTitle').textContent = 'API Key Required';
    el('setupDesc').textContent = 'Add your Gemini API key in Settings to start analyzing jobs.';
    showState('setupCard');
    return;
  }
  if (!profile?.resumeText) {
    el('setupTitle').textContent = 'Resume Required';
    el('setupDesc').textContent = 'Upload your resume PDF in Settings to enable job fit analysis.';
    showState('setupCard');
    return;
  }

  // Try to get JD for this tab
  if (currentTabId) {
    const stored = await chrome.storage.local.get([
      `jd_${currentTabId}`,
      `analysis_${currentTabId}`
    ]);
    currentJD = stored[`jd_${currentTabId}`];
    const analysis = stored[`analysis_${currentTabId}`];

    if (currentJD) {
      // Update job info bar
      el('jobTitle').textContent = (currentJD.title || 'Job posting').slice(0, 60);
      el('jobCompany').textContent = currentJD.company || '—';
      el('platformBadge').textContent = currentJD.platform || 'Job Board';
      showFlex('jobInfoBar');
      showFlex('bottomBar');

      if (analysis?.status === 'done' && analysis.result) {
        renderAnalysis(analysis.result);
      } else if (analysis?.status === 'analyzing') {
        showState('analyzingState');
        el('progressFill').style.width = `${analysis.progress || 10}%`;
        el('analyzeMessage').textContent = analysis.message || 'Analyzing...';
      } else if (analysis?.status === 'error') {
        el('errorMsg').textContent = analysis.error || 'Analysis failed. Please retry.';
        showState('errorState');
        showFlex('bottomBar');
      } else {
        // JD found but no analysis yet
        showState('emptyState');
        el('emptyState').querySelector('.empty-title').textContent = 'Job detected — ready to analyze!';
        el('emptyState').querySelector('.empty-sub').textContent =
          `${currentJD.title || 'Role'} at ${currentJD.company || 'Company'}`;
        showFlex('bottomBar');
      }
    } else {
      showState('emptyState');
    }
  } else {
    showState('emptyState');
  }
}

// ─── Storage Change Listener (live updates) ──────────────────────────────────

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;

  const analysisKey = currentTabId ? `analysis_${currentTabId}` : null;
  const jdKey       = currentTabId ? `jd_${currentTabId}` : null;

  if (analysisKey && changes[analysisKey]) {
    const newVal = changes[analysisKey].newValue;
    if (!newVal) return;

    if (newVal.status === 'analyzing') {
      showState('analyzingState');
      hide('bottomBar'); // hide during analysis to avoid re-trigger
      const prog = el('progressFill');
      if (prog) prog.style.width = `${newVal.progress || 10}%`;
      const msg = el('analyzeMessage');
      if (msg) msg.textContent = newVal.message || 'Analyzing...';
    } else if (newVal.status === 'done' && newVal.result) {
      showFlex('bottomBar');
      renderAnalysis(newVal.result);
    } else if (newVal.status === 'error') {
      el('errorMsg').textContent = newVal.error || 'Analysis failed.';
      showState('errorState');
      showFlex('bottomBar');
    }
  }

  if (jdKey && changes[jdKey]) {
    const jd = changes[jdKey].newValue;
    if (jd && !currentJD) {
      currentJD = jd;
      el('jobTitle').textContent = (jd.title || 'Job posting').slice(0, 60);
      el('jobCompany').textContent = jd.company || '—';
      el('platformBadge').textContent = jd.platform || 'Job Board';
      showFlex('jobInfoBar');
      showFlex('bottomBar');
      if (el('emptyState').style.display !== 'none') {
        el('emptyState').querySelector('.empty-title').textContent = 'Job detected — ready to analyze!';
        el('emptyState').querySelector('.empty-sub').textContent =
          `${jd.title || 'Role'} at ${jd.company || 'Company'}`;
      }
    }
  }
});

// ─── Button Handlers ─────────────────────────────────────────────────────────

el('btnAnalyze').addEventListener('click', async () => {
  if (!currentTabId) return;

  el('btnAnalyze').disabled = true;
  el('btnAnalyze').innerHTML = `<span class="btn-icon">⏳</span> Analyzing…`;

  const response = await sendMsg('ANALYZE_JOB', { tabId: currentTabId });

  el('btnAnalyze').disabled = false;
  el('btnAnalyze').innerHTML = `<span class="btn-icon">⚡</span> Analyze This Job`;

  if (response?.error) {
    el('errorMsg').textContent = response.error;
    showState('errorState');
    showFlex('bottomBar');
  }
});

el('btnRetry').addEventListener('click', () => el('btnAnalyze').click());

el('btnSettings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

el('btnGoSettings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

el('btnSave').addEventListener('click', async () => {
  if (!analysisData || !currentJD) return;

  const response = await sendMsg('SAVE_SNAPSHOT', {
    url:                currentJD.applyUrl,
    company:            currentJD.company,
    title:              currentJD.title,
    platform:           currentJD.platform,
    score:              analysisData.score,
    jdText:             currentJD.description || '',
    resumeSnapshotText: '', // populated server-side
    analysisResult:     analysisData,
    tailoredBullets:    analysisData.tailoredBullets || [],
    interviewQuestions: analysisData.interviewQuestions || [],
    status:             'analyzed'
  });

  if (response?.success) {
    el('btnSave').innerHTML = '✅ Saved!';
    el('btnSave').style.color = '#10B981';
    setTimeout(() => {
      el('btnSave').innerHTML = '💾';
      el('btnSave').style.color = '';
    }, 2500);
  }
});

// ─── Smart Paste: manual question input ─────────────────────────────────────

el('btnGenerateAnswer').addEventListener('click', async () => {
  const q = el('customQuestion').value.trim();
  if (!q) return;

  el('btnGenerateAnswer').textContent = '⏳ Generating...';
  el('btnGenerateAnswer').disabled = true;
  hide('generatedAnswerWrap');

  const response = await sendMsg('SMART_PASTE', {
    question: q,
    company:      currentJD?.company || '',
    jobTitle:     currentJD?.title || '',
    aboutCompany: currentJD?.aboutCompany || ''
  });

  el('btnGenerateAnswer').textContent = 'Generate Answer';
  el('btnGenerateAnswer').disabled = false;

  if (response?.answer) {
    el('generatedAnswer').textContent = response.answer;
    show('generatedAnswerWrap');
  } else {
    el('generatedAnswer').textContent = response?.error || 'Failed to generate answer.';
    show('generatedAnswerWrap');
  }
});

el('btnCopyAnswer').addEventListener('click', () => {
  const text = el('generatedAnswer').textContent;
  copyToClipboard(text, el('btnCopyAnswer'));
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

function escapeHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeAttr(str) {
  return String(str).replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', loadCurrentState);

// Re-run when user switches tabs (side panel persists across tabs)
chrome.tabs.onActivated.addListener(() => {
  currentJD = null;
  analysisData = null;
  clearEl('matchList'); clearEl('gapList'); clearEl('bulletList'); clearEl('questionList'); clearEl('semanticList');
  hide('jobInfoBar'); hide('btnSave'); hide('appTipCard'); hide('insightCard'); hide('generatedAnswerWrap');
  loadCurrentState();
});
