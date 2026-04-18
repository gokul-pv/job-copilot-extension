/* ─── JobCopilot Settings Page Logic ─────────────────────────────────── */
'use strict';

// ─── Message Helper ──────────────────────────────────────────────────────────

function sendMsg(type, payload) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type, payload }, response => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(response);
    });
  });
}

// ─── Toast ───────────────────────────────────────────────────────────────────

function showToast(msg, type = 'success') {
  const toast = document.getElementById('toast');
  toast.textContent = (type === 'success' ? '✅ ' : '❌ ') + msg;
  toast.className = `toast ${type} visible`;
  setTimeout(() => { toast.className = 'toast'; }, 3500);
}

// ─── Navigation ──────────────────────────────────────────────────────────────

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', e => {
    e.preventDefault();
    const section = item.dataset.section;

    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.settings-section').forEach(s => s.classList.remove('active'));

    item.classList.add('active');
    const sec = document.getElementById(`section-${section}`);
    if (sec) sec.classList.add('active');
  });
});

// ─── Load Persisted Data ──────────────────────────────────────────────────────

async function loadStoredData() {
  const [settings, profile] = await Promise.all([
    sendMsg('GET_SETTINGS'),
    sendMsg('GET_PROFILE')
  ]);

  // API Keys
  if (settings?.geminiKey) {
    document.getElementById('geminiKey').value = settings.geminiKey;
    document.getElementById('geminiKeyStatus').textContent = '✅ Key saved';
    document.getElementById('geminiKeyStatus').className = 'key-status valid';
  }
  if (settings?.serpApiKey) document.getElementById('serpApiKey').value = settings.serpApiKey;
  // Generation model
  const savedModel = settings?.model || 'gemini-2.5-flash';
  const modelSel   = document.getElementById('modelSelect');
  const modelCustom = document.getElementById('modelCustom');
  if ([...modelSel.options].some(o => o.value === savedModel)) {
    modelSel.value = savedModel;
    modelCustom.value = '';
  } else {
    // Not in dropdown — show in custom field and dim the dropdown
    modelCustom.value = savedModel;
    modelSel.style.opacity = '0.45';
  }

  // Embedding model
  const savedEmbed  = settings?.embeddingModel || 'text-embedding-005';
  const embedSel    = document.getElementById('embeddingModelSelect');
  const embedCustom = document.getElementById('embeddingModelCustom');
  if ([...embedSel.options].some(o => o.value === savedEmbed)) {
    embedSel.value = savedEmbed;
    embedCustom.value = '';
  } else {
    embedCustom.value = savedEmbed;
    embedSel.style.opacity = '0.45';
  }

  // Advanced toggles
  document.getElementById('autoAnalyze').checked  = !!settings?.autoAnalyze;
  document.getElementById('piiRedaction').checked  = settings?.piiRedaction !== false;
  document.getElementById('smartPaste').checked    = settings?.smartPaste !== false;

  // Preferences
  if (settings?.preferences) document.getElementById('preferences').value = settings.preferences;

  // GitHub
  if (settings?.githubUrl) document.getElementById('githubUrl').value = settings.githubUrl;
  if (settings?.githubToken) document.getElementById('githubToken').value = '●'.repeat(12); // masked

  // Resume status
  if (profile?.resumeText) {
    showResumeStatus(profile);
  }

  // GitHub status
  if (profile?.githubData) {
    showGitHubStatus(profile.githubData);
    renderGitHubRepos(profile.githubData.repos);
  }
}

// ─── Section: Resume ─────────────────────────────────────────────────────────

const dropZone   = document.getElementById('dropZone');
const resumeInput = document.getElementById('resumeInput');

dropZone.addEventListener('click', () => resumeInput.click());
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file) handleResumeFile(file);
});

resumeInput.addEventListener('change', () => {
  if (resumeInput.files[0]) handleResumeFile(resumeInput.files[0]);
});

async function handleResumeFile(file) {
  if (file.type !== 'application/pdf') {
    showToast('Please upload a PDF file', 'error');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    showToast('File too large (max 10MB)', 'error');
    return;
  }

  // ── Pre-flight: ensure we have an API key ─────────────────────────────────
  const preSettings = await sendMsg('GET_SETTINGS');
  let effectiveKey  = preSettings?.geminiKey;

  if (!effectiveKey) {
    // Maybe the user typed the key in the form but hasn't clicked Save yet
    const formKey = document.getElementById('geminiKey').value.trim();
    if (formKey) {
      // Auto-save it so the service worker can use it
      await sendMsg('SAVE_SETTINGS', { ...preSettings, geminiKey: formKey });
      effectiveKey = formKey;
      document.getElementById('geminiKeyStatus').textContent = '✅ Key auto-saved';
      document.getElementById('geminiKeyStatus').className = 'key-status valid';
    } else {
      showApiKeyRequiredBanner();
      return;
    }
  }
  // ─────────────────────────────────────────────────────────────────────────────

  dropZone.style.display = 'none';
  const progressWrap = document.getElementById('resumeProgress');
  progressWrap.style.display = 'flex';
  progressWrap.style.flexDirection = 'column';

  const fillEl = document.getElementById('resumeProgressFill');
  const labelEl = document.getElementById('resumeProgressLabel');

  // Animate progress
  let progress = 10;
  fillEl.style.width = `${progress}%`;
  labelEl.textContent = 'Reading PDF file...';

  const reader = new FileReader();
  reader.onloadstart = () => { progress = 20; fillEl.style.width = `${progress}%`; };
  reader.onprogress = (e) => {
    if (e.lengthComputable) {
      progress = 20 + (e.loaded / e.total) * 20;
      fillEl.style.width = `${progress}%`;
    }
  };

  reader.onload = async (e) => {
    fillEl.style.width = '40%';
    labelEl.textContent = 'Sending to Gemini AI for parsing...';

    // Extract base64 (remove data:application/pdf;base64, prefix)
    const base64 = e.target.result.split(',')[1];

    const animInterval = setInterval(() => {
      if (progress < 85) { progress += 5; fillEl.style.width = `${progress}%`; }
    }, 800);

    const response = await sendMsg('EXTRACT_RESUME', { pdfBase64: base64 });

    clearInterval(animInterval);

    if (response?.error) {
      progressWrap.style.display = 'none';
      dropZone.style.display = 'flex';
      showToast(response.error, 'error');
      return;
    }

    fillEl.style.width = '100%';
    labelEl.textContent = 'Resume parsed successfully!';

    setTimeout(async () => {
      progressWrap.style.display = 'none';
      const profile = await sendMsg('GET_PROFILE');
      showResumeStatus(profile);
      renderResumePreview(response.data);
      showToast('Resume uploaded and parsed successfully!');
    }, 600);
  };

  reader.onerror = () => {
    progressWrap.style.display = 'none';
    dropZone.style.display = 'flex';
    showToast('Failed to read file', 'error');
  };

  reader.readAsDataURL(file);
}

// Show a clear warning banner with a link to the API Keys section
function showApiKeyRequiredBanner() {
  // Reuse the privacy note area — insert a temporary alert above the drop zone
  const existing = document.getElementById('apiKeyRequiredAlert');
  if (existing) return; // already shown

  const alert = document.createElement('div');
  alert.id = 'apiKeyRequiredAlert';
  alert.style.cssText = [
    'display:flex', 'align-items:flex-start', 'gap:10px',
    'padding:12px 14px', 'border-radius:10px', 'margin-bottom:4px',
    'background:rgba(244,63,94,0.08)', 'border:1px solid rgba(244,63,94,0.3)',
    'font-size:12px', 'color:#F43F5E', 'line-height:1.55'
  ].join(';');

  alert.innerHTML = `
    <span style="font-size:16px;flex-shrink:0">⚠️</span>
    <span>
      <strong>Gemini API key required</strong> to parse your resume.<br>
      Please
      <a href="#" id="alertGoToApiKeys" style="color:#6366F1;text-decoration:underline">save your API key first</a>,
      then upload your PDF.
    </span>`;

  // Insert just above drop zone
  dropZone.parentNode.insertBefore(alert, dropZone);

  document.getElementById('alertGoToApiKeys').addEventListener('click', e => {
    e.preventDefault();
    // Switch to the API Keys section
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.settings-section').forEach(s => s.classList.remove('active'));
    document.querySelector('[data-section="api"]').classList.add('active');
    document.getElementById('section-api').classList.add('active');
    document.getElementById('geminiKey').focus();
    // Remove the alert
    alert.remove();
  });
}

function showResumeStatus(profile) {
  const card = document.getElementById('resumeStatusCard');
  card.style.display = 'flex';
  document.getElementById('resumeName').textContent =
    profile.resumeData?.name || profile.resumeName || 'Resume loaded';
  const parsedAt = profile.resumeParsedAt
    ? `Parsed ${new Date(profile.resumeParsedAt).toLocaleDateString()}`
    : 'Parsed successfully';
  document.getElementById('resumeMeta').textContent = parsedAt;
  dropZone.style.display = 'none';
}

function renderResumePreview(data) {
  if (!data) return;
  const preview = document.getElementById('resumePreview');
  const content = document.getElementById('resumePreviewContent');
  preview.style.display = 'flex';

  const fields = [
    { label: 'Name',       value: data.name },
    { label: 'Location',   value: data.location },
    { label: 'Title',      value: data.currentTitle },
    { label: 'Experience', value: `${(data.experience || []).length} roles` },
    { label: 'Education',  value: (data.education || [])[0]?.degree || '—' },
    { label: 'Top Skills', value: (data.skills?.technical || []).slice(0, 5).join(', ') || '—' }
  ];

  content.innerHTML = fields.map(f => `
    <div class="preview-field">
      <div class="preview-field-label">${f.label}</div>
      <div class="preview-field-value">${f.value || '—'}</div>
    </div>`).join('');
}

document.getElementById('btnClearResume').addEventListener('click', async () => {
  if (!confirm('Remove resume from JobCopilot?')) return;
  await Promise.all([
    sendMsg('CLEAR_PROFILE_FIELD', { field: 'resumeData' }),
    sendMsg('CLEAR_PROFILE_FIELD', { field: 'resumeText' }),
    sendMsg('CLEAR_PROFILE_FIELD', { field: 'resumeParsedAt' })
  ]);
  document.getElementById('resumeStatusCard').style.display = 'none';
  document.getElementById('resumePreview').style.display = 'none';
  dropZone.style.display = 'flex';
  showToast('Resume removed');
});

// ─── Section: GitHub ─────────────────────────────────────────────────────────

document.getElementById('btnParseGithub').addEventListener('click', async () => {
  const url   = document.getElementById('githubUrl').value.trim();
  const token = document.getElementById('githubToken').value.trim().replace(/●+/, '');

  if (!url) { showToast('Enter a GitHub URL or username', 'error'); return; }

  const btn = document.getElementById('btnParseGithub');
  btn.disabled = true;
  btn.innerHTML = `<span>⏳</span> Fetching repositories...`;

  const response = await sendMsg('PARSE_GITHUB', { url, token: token || null });

  btn.disabled = false;
  btn.innerHTML = `<span>🐙</span> Connect GitHub`;

  if (response?.error) {
    showToast(response.error, 'error');
    return;
  }

  // Save URL to settings
  const settings = await sendMsg('GET_SETTINGS');
  await sendMsg('SAVE_SETTINGS', { ...settings, githubUrl: url });

  showGitHubStatus(response.data);
  renderGitHubRepos(response.data.repos);
  showToast(`GitHub connected: ${response.data.repos.length} top repos loaded`);
});

function showGitHubStatus(data) {
  const card = document.getElementById('githubStatusCard');
  card.style.display = 'flex';
  document.getElementById('githubName').textContent = data.name || data.username;
  document.getElementById('githubMeta').textContent =
    `${data.publicRepos} public repos · ${data.followers} followers · parsed ${new Date(data.parsedAt).toLocaleDateString()}`;
}

function renderGitHubRepos(repos) {
  const container = document.getElementById('githubRepos');
  const list = document.getElementById('repoList');
  container.style.display = 'flex';
  container.style.flexDirection = 'column';

  list.innerHTML = (repos || []).map(r => `
    <div class="repo-card">
      <div class="repo-stars">⭐ ${r.stars}</div>
      <div class="repo-info">
        <div class="repo-name"><a href="${r.htmlUrl}" target="_blank">${r.name}</a></div>
        <div class="repo-desc">${r.description || 'No description'}</div>
        <div class="repo-langs">${(r.languages || []).map(l => `<span class="lang-tag">${l}</span>`).join('')}</div>
      </div>
    </div>`).join('');
}

document.getElementById('btnClearGithub').addEventListener('click', async () => {
  if (!confirm('Disconnect GitHub from JobCopilot?')) return;
  await sendMsg('CLEAR_PROFILE_FIELD', { field: 'githubData' });
  document.getElementById('githubStatusCard').style.display = 'none';
  document.getElementById('githubRepos').style.display = 'none';
  document.getElementById('githubUrl').value = '';
  showToast('GitHub disconnected');
});

// ─── Section: Preferences ────────────────────────────────────────────────────

const TEMPLATES = {
  ml: 'I am looking for an ML Engineer or Applied Scientist role in London or remote, focused on LLMs, Computer Vision, or Reinforcement Learning. Targeting £70-100k+ in a tech startup or research lab with strong engineering culture.',
  swe: 'I want a Senior Software Engineer role in a product-focused tech company (London preferred, open to remote). I specialise in backend distributed systems with Python and Go. Looking for £80-120k and opportunities to work on high-scale infrastructure.',
  ds: 'I am seeking a Data Scientist or Analytics Engineer role with a focus on causal inference and experimentation. Preferably in fintech, healthtech, or e-commerce. London or remote, £65-90k.',
  research: 'I am targeting a Research Scientist or Research Engineer role (PhD track or post-PhD) in AI/ML, ideally at a top research lab (DeepMind, Meta AI, etc.) or cutting-edge startup. Focus on generative models, reinforcement learning, or multimodal systems.'
};

document.querySelectorAll('.chip').forEach(chip => {
  chip.addEventListener('click', () => {
    const tpl = chip.dataset.template;
    if (TEMPLATES[tpl]) {
      document.getElementById('preferences').value = TEMPLATES[tpl];
    }
  });
});

document.getElementById('btnSavePreferences').addEventListener('click', async () => {
  const preferences = document.getElementById('preferences').value.trim();
  const settings = await sendMsg('GET_SETTINGS');
  await sendMsg('SAVE_SETTINGS', { ...settings, preferences });
  showToast('Preferences saved');
});

// ─── Section: API Keys ────────────────────────────────────────────────────────

// ─── Custom Model Live Feedback ────────────────────────────────────────────────

function wireDimToggle(customInputId, selectId) {
  const input = document.getElementById(customInputId);
  const select = document.getElementById(selectId);
  if (!input || !select) return;

  input.addEventListener('input', () => {
    const hasCustom = input.value.trim().length > 0;
    select.style.opacity  = hasCustom ? '0.4' : '1';
    select.style.pointerEvents = hasCustom ? 'none' : '';
  });
}

wireDimToggle('modelCustom',         'modelSelect');
wireDimToggle('embeddingModelCustom', 'embeddingModelSelect');

// ─── Section: API Keys ────────────────────────────────────────────────────────

document.getElementById('btnToggleGeminiKey').addEventListener('click', () => {
  const input = document.getElementById('geminiKey');
  input.type = input.type === 'password' ? 'text' : 'password';
});

document.getElementById('btnSaveApiKeys').addEventListener('click', async () => {
  const geminiKey      = document.getElementById('geminiKey').value.trim();
  const serpApiKey     = document.getElementById('serpApiKey').value.trim();
  // Resolve effective model: custom input wins if non-empty
  const rawModel          = document.getElementById('modelCustom').value.trim();
  const rawEmbeddingModel = document.getElementById('embeddingModelCustom').value.trim();
  const model          = rawModel          || document.getElementById('modelSelect').value;
  const embeddingModel = rawEmbeddingModel || document.getElementById('embeddingModelSelect').value;

  if (!geminiKey) { showToast('Gemini API key is required', 'error'); return; }

  const existing = await sendMsg('GET_SETTINGS');
  await sendMsg('SAVE_SETTINGS', { ...existing, geminiKey, serpApiKey, model, embeddingModel });

  document.getElementById('geminiKeyStatus').textContent = '✅ Key saved';
  document.getElementById('geminiKeyStatus').className = 'key-status valid';

  // Remove the "API key required" alert from Resume section if it's shown
  document.getElementById('apiKeyRequiredAlert')?.remove();

  showToast('API keys saved');
});

document.getElementById('btnTestApi').addEventListener('click', async () => {
  const geminiKey = document.getElementById('geminiKey').value.trim();
  if (!geminiKey) { showToast('Enter your Gemini API key first', 'error'); return; }

  const btn = document.getElementById('btnTestApi');
  const result = document.getElementById('testResult');
  btn.disabled = true;
  btn.textContent = 'Testing...';
  result.textContent = '';

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Say "ok" in 1 word.' }] }] })
      }
    );
    if (res.ok) {
      result.textContent = '✅ Connection successful! Gemini API is working.';
      result.className = 'test-result success';
    } else {
      const err = await res.json();
      result.textContent = `❌ ${err.error?.message || 'API key invalid'}`;
      result.className = 'test-result error';
    }
  } catch (e) {
    result.textContent = `❌ Network error: ${e.message}`;
    result.className = 'test-result error';
  }

  btn.disabled = false;
  btn.textContent = 'Test Connection';
});

// ─── Section: Advanced ────────────────────────────────────────────────────────

document.getElementById('btnSaveAdvanced').addEventListener('click', async () => {
  const autoAnalyze  = document.getElementById('autoAnalyze').checked;
  const piiRedaction = document.getElementById('piiRedaction').checked;
  const smartPaste   = document.getElementById('smartPaste').checked;
  const existing = await sendMsg('GET_SETTINGS');
  await sendMsg('SAVE_SETTINGS', { ...existing, autoAnalyze, piiRedaction, smartPaste });
  showToast('Advanced settings saved');
});

document.getElementById('btnClearAll').addEventListener('click', async () => {
  if (!confirm('Clear ALL JobCopilot data? This cannot be undone.')) return;
  await chrome.storage.local.clear();
  showToast('All data cleared. Reloading...');
  setTimeout(() => location.reload(), 1500);
});

// ─── Boot ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', loadStoredData);
