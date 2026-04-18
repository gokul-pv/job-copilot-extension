/**
 * JobCopilot Vault Page — Application History Browser
 * Uses ES Module imports directly from lib/indexeddb.js
 */

import {
  getAllSnapshots,
  getSnapshot,
  updateSnapshot,
  deleteSnapshot,
  getStats,
  exportAllAsJSON,
  exportAllAsCSV
} from '../lib/indexeddb.js';

// ─── State ────────────────────────────────────────────────────────────────────

let allSnapshots = [];
let currentSnapshotId = null;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function escapeHTML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function scoreClass(score) {
  if (score == null) return 'none';
  if (score >= 80) return 'high';
  if (score >= 60) return 'mid';
  return 'low';
}

function statusLabel(status) {
  const map = {
    analyzed:    '📊 Analyzed',
    applied:     '📨 Applied',
    interviewing:'🤝 Interviewing',
    offered:     '🎉 Offered',
    rejected:    '❌ Rejected'
  };
  return map[status] || status;
}

// ─── Load & Render Table ──────────────────────────────────────────────────────

async function loadAndRender() {
  const [snapshots, stats] = await Promise.all([getAllSnapshots(), getStats()]);
  allSnapshots = snapshots;

  // Stats bar
  document.getElementById('svTotal').textContent       = stats.total;
  document.getElementById('svApplied').textContent     = stats.applied;
  document.getElementById('svInterviewing').textContent= stats.interviewing;
  document.getElementById('svOffered').textContent     = stats.offered;
  document.getElementById('svAvgScore').textContent    = stats.avgScore != null ? `${stats.avgScore}` : '—';

  renderTable(getFilteredSorted());
}

function getFilteredSorted() {
  const search = document.getElementById('searchInput').value.toLowerCase();
  const status = document.getElementById('filterStatus').value;
  const sortBy = document.getElementById('sortBy').value;

  let list = allSnapshots.filter(s => {
    const matchesText = !search ||
      (s.company || '').toLowerCase().includes(search) ||
      (s.title   || '').toLowerCase().includes(search);
    const matchesStatus = !status || s.status === status;
    return matchesText && matchesStatus;
  });

  if (sortBy === 'score') {
    list = list.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  } else if (sortBy === 'company') {
    list = list.sort((a, b) => (a.company || '').localeCompare(b.company || ''));
  }
  // default: date (already sorted newest first from DB)

  return list;
}

function renderTable(snapshots) {
  const empty = document.getElementById('vaultEmpty');
  const tableWrap = document.getElementById('vaultTableWrap');
  const tbody = document.getElementById('vaultTableBody');

  if (snapshots.length === 0) {
    empty.style.display = 'flex';
    tableWrap.style.display = 'none';
    return;
  }

  empty.style.display = 'none';
  tableWrap.style.display = 'block';

  tbody.innerHTML = snapshots.map(s => {
    const sc = s.score;
    const scCls = scoreClass(sc);
    return `
    <tr data-id="${s.id}">
      <td class="company-cell">${escapeHTML(s.company)}</td>
      <td class="role-cell" title="${escapeHTML(s.title)}">${escapeHTML((s.title || '').slice(0, 40))}</td>
      <td class="platform-cell"><span>${escapeHTML(s.platform)}</span></td>
      <td class="date-cell">${formatDate(s.timestamp)}</td>
      <td class="score-cell">
        <span class="score-pill ${scCls}">${sc != null ? sc : '—'}</span>
      </td>
      <td>
        <span class="status-pill ${s.status}">${statusLabel(s.status)}</span>
      </td>
      <td class="action-btns" onclick="event.stopPropagation()">
        <button class="tbl-btn" data-action="view" data-id="${s.id}">View</button>
        <button class="tbl-btn danger" data-action="delete" data-id="${s.id}">Delete</button>
      </td>
    </tr>`;
  }).join('');

  // Row click → open modal
  tbody.querySelectorAll('tr').forEach(row => {
    row.addEventListener('click', () => openModal(parseInt(row.dataset.id)));
  });

  // Action buttons
  tbody.querySelectorAll('[data-action="view"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); openModal(parseInt(btn.dataset.id)); });
  });
  tbody.querySelectorAll('[data-action="delete"]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      if (!confirm('Delete this application snapshot?')) return;
      await deleteSnapshot(parseInt(btn.dataset.id));
      await loadAndRender();
    });
  });
}

// ─── Filter / Sort Events ─────────────────────────────────────────────────────

['searchInput', 'filterStatus', 'sortBy'].forEach(id => {
  document.getElementById(id)?.addEventListener('input', () => renderTable(getFilteredSorted()));
  document.getElementById(id)?.addEventListener('change', () => renderTable(getFilteredSorted()));
});

// ─── Detail Modal ─────────────────────────────────────────────────────────────

async function openModal(id) {
  const snapshot = await getSnapshot(id);
  if (!snapshot) return;

  currentSnapshotId = id;
  const result = snapshot.analysisResult;

  // Header
  document.getElementById('modalTitle').textContent    = snapshot.title || 'Unknown Role';
  document.getElementById('modalSubtitle').textContent = snapshot.company || 'Unknown Company';
  document.getElementById('modalPlatform').textContent = snapshot.platform || '—';
  document.getElementById('modalDate').textContent     = formatDate(snapshot.timestamp);
  const urlEl = document.getElementById('modalUrl');
  urlEl.href = snapshot.url || '#';
  urlEl.textContent = snapshot.url ? 'Open Posting ↗' : 'No URL';

  // Overview tab
  const scoreBig = document.getElementById('modalScore');
  scoreBig.textContent = result?.score ?? '—';
  const scoreColor = result?.score >= 80 ? '#10B981' : result?.score >= 60 ? '#F59E0B' : '#F43F5E';
  scoreBig.style.color = result?.score != null ? scoreColor : '#4B5563';

  // Matches
  const matchesEl = document.getElementById('modalMatches');
  matchesEl.innerHTML = (result?.matches || []).map(m => `
    <div class="mini-match">
      <div class="mini-title">${escapeHTML(m.jdRequirement || '')}</div>
      <span>${escapeHTML(m.candidateStrength || '')}</span>
    </div>`).join('') || '<div class="mini-match">No data</div>';

  // Gaps
  const gapsEl = document.getElementById('modalGaps');
  gapsEl.innerHTML = (result?.gaps || []).map(g => `
    <div class="mini-gap ${g.severity || 'low'}">
      <div class="mini-title">${escapeHTML(g.jdRequirement || '')}</div>
      <span>${escapeHTML(g.suggestion || '')}</span>
    </div>`).join('') || '<div class="mini-gap low">No gaps data</div>';

  // Notes
  document.getElementById('modalNotes').value = snapshot.notes || '';

  // Bullets tab
  const bulletsEl = document.getElementById('modalBullets');
  bulletsEl.innerHTML = (result?.tailoredBullets || snapshot.tailoredBullets || []).map(b => `
    <div class="mini-bullet">
      <div class="mini-title">✨ Tailored</div>
      <span>${escapeHTML(b.tailored || '')}</span>
    </div>`).join('') || '<div class="mini-bullet">No bullets saved</div>';

  // Questions tab
  const questionsEl = document.getElementById('modalQuestions');
  questionsEl.innerHTML = (result?.interviewQuestions || snapshot.interviewQuestions || []).map((q, i) => `
    <div class="mini-question">
      <div class="mini-title">Q${i + 1}: ${escapeHTML(q.question || '')}</div>
      <span>${escapeHTML(q.whyItImpresses || '')}</span>
    </div>`).join('') || '<div class="mini-question">No questions saved</div>';

  // JD tab
  document.getElementById('modalJdText').textContent = snapshot.jdText || 'JD text not available';

  // Status
  const statusSel = document.getElementById('modalStatusSelect');
  statusSel.value = snapshot.status || 'analyzed';

  // Reset tabs
  document.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.modal-tab-content').forEach(t => t.classList.remove('active'));
  document.querySelector('.modal-tab').classList.add('active');
  document.getElementById('mtab-overview').classList.add('active');

  // Show modal
  document.getElementById('detailModal').style.display = 'flex';
}

// ─── Modal Tab Switching ──────────────────────────────────────────────────────

document.querySelectorAll('.modal-tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.modal-tab-content').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    const tab = document.getElementById(`mtab-${btn.dataset.mtab}`);
    if (tab) tab.classList.add('active');
  });
});

document.getElementById('btnModalClose').addEventListener('click', () => {
  document.getElementById('detailModal').style.display = 'none';
  currentSnapshotId = null;
});

document.getElementById('detailModal').addEventListener('click', e => {
  if (e.target.id === 'detailModal') {
    document.getElementById('detailModal').style.display = 'none';
    currentSnapshotId = null;
  }
});

document.getElementById('btnSaveNotes').addEventListener('click', async () => {
  if (!currentSnapshotId) return;
  const notes = document.getElementById('modalNotes').value;
  await updateSnapshot(currentSnapshotId, { notes });
  allSnapshots = allSnapshots.map(s =>
    s.id === currentSnapshotId ? { ...s, notes } : s
  );
  document.getElementById('btnSaveNotes').textContent = '✅ Saved';
  setTimeout(() => document.getElementById('btnSaveNotes').textContent = 'Save Notes', 2000);
});

document.getElementById('btnUpdateStatus').addEventListener('click', async () => {
  if (!currentSnapshotId) return;
  const status = document.getElementById('modalStatusSelect').value;
  await updateSnapshot(currentSnapshotId, { status });
  await loadAndRender();
  document.getElementById('detailModal').style.display = 'none';
});

document.getElementById('btnDeleteSnapshot').addEventListener('click', async () => {
  if (!currentSnapshotId) return;
  if (!confirm('Delete this snapshot permanently?')) return;
  await deleteSnapshot(currentSnapshotId);
  document.getElementById('detailModal').style.display = 'none';
  currentSnapshotId = null;
  await loadAndRender();
});

// ─── Export ───────────────────────────────────────────────────────────────────

document.getElementById('btnExportJSON').addEventListener('click', async () => {
  const data = await exportAllAsJSON();
  downloadFile(data, 'jobcopilot-vault.json', 'application/json');
});

document.getElementById('btnExportCSV').addEventListener('click', async () => {
  const data = await exportAllAsCSV();
  downloadFile(data, 'jobcopilot-vault.csv', 'text/csv');
});

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

loadAndRender();
