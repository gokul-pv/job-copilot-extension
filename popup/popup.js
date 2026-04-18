/* ─── JobCopilot Popup Logic ──────────────────────────────────────────── */
'use strict';

async function sendMsg(type, payload) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type, payload }, response => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(response);
    });
  });
}

async function init() {
  // ── Load vault stats ──
  const stats = await sendMsg('GET_VAULT_STATS');
  if (!stats?.error) {
    document.getElementById('statTotal').textContent       = stats.total ?? 0;
    document.getElementById('statApplied').textContent     = stats.applied ?? 0;
    document.getElementById('statInterviewing').textContent= stats.interviewing ?? 0;
    document.getElementById('statAvgScore').textContent    = stats.avgScore != null ? `${stats.avgScore}` : '—';
  }

  // ── Check settings completeness ──
  const settings = await sendMsg('GET_SETTINGS');
  const profile  = await sendMsg('GET_PROFILE');

  const issues = [];
  if (!settings?.geminiKey) issues.push('Gemini API key missing');
  else if (!profile?.resumeText) issues.push('Resume not uploaded');

  const setupWarning = document.getElementById('setupWarning');
  if (issues.length > 0) {
    setupWarning.style.display = 'flex';
    document.getElementById('setupWarningText').textContent = issues[0];
  }

  // ── Profile status footer ──
  const profileStatus = document.getElementById('profileStatus');
  if (profile?.resumeData?.name) {
    profileStatus.textContent = `${profile.resumeData.name}`;
    profileStatus.style.color = '#10B981';
  } else if (profile?.resumeText) {
    profileStatus.textContent = 'Resume loaded';
    profileStatus.style.color = '#10B981';
  }

  // ── Check current tab for JD data ──
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    const stored = await chrome.storage.local.get([`jd_${tab.id}`, `analysis_${tab.id}`]);
    const jd = stored[`jd_${tab.id}`];
    const analysis = stored[`analysis_${tab.id}`];

    const card = document.getElementById('pageStatusCard');
    const icon = document.getElementById('pageStatusIcon');
    const title = document.getElementById('pageStatusTitle');
    const sub   = document.getElementById('pageStatusSub');
    const dot   = document.getElementById('statusDot');

    if (jd) {
      card.classList.add('is-job');
      icon.textContent = '🎯';
      title.textContent = jd.title ? jd.title.slice(0, 40) : 'Job page detected';
      sub.textContent   = jd.company || jd.platform || 'Unknown company';
      dot.classList.add('active');
    } else {
      icon.textContent = '🔍';
      title.textContent = 'Not a job page';
      sub.textContent   = 'Navigate to LinkedIn, Glassdoor, etc.';
    }

    // Show score banner if analysis exists
    if (analysis?.status === 'done' && analysis.result) {
      const banner = document.getElementById('scoreBanner');
      const score  = analysis.result.score;
      const info   = analysis.result.jobInfo;
      banner.style.display = 'flex';
      document.getElementById('popupScore').textContent  = score ?? '—';
      document.getElementById('popupCompany').textContent = (info?.company || '').slice(0, 20);

      const scoreEl = document.getElementById('popupScore');
      if (score >= 80) scoreEl.style.color = '#10B981';
      else if (score >= 60) scoreEl.style.color = '#F59E0B';
      else scoreEl.style.color = '#F43F5E';
    }

    if (analysis?.status === 'analyzing') {
      dot.className = 'status-dot analyzing';
    }
  }

  // ── Button handlers ──
  document.getElementById('btnOpenPanel').addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      await chrome.sidePanel.open({ tabId: tab.id });
      window.close();
    }
  });

  document.getElementById('btnSettings').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  document.getElementById('btnVault').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('vault/vault.html') });
    window.close();
  });
}

document.addEventListener('DOMContentLoaded', init);
