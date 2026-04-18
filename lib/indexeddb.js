/**
 * IndexedDB wrapper for the Application Vault.
 * Stores application snapshots: JD text, resume version used,
 * analysis results, tailored bullets, and application status.
 */

const DB_NAME = 'JobCopilotDB';
const DB_VERSION = 1;
const STORE_NAME = 'applications';

let _db = null;

/**
 * Open (or reuse) the IndexedDB connection.
 */
function openDB() {
  if (_db) return Promise.resolve(_db);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: 'id',
          autoIncrement: true
        });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('company', 'company', { unique: false });
        store.createIndex('url', 'url', { unique: false });
        store.createIndex('status', 'status', { unique: false });
      }
    };

    request.onsuccess = (event) => {
      _db = event.target.result;
      // Reset _db on unexpected close
      _db.onclose = () => { _db = null; };
      resolve(_db);
    };

    request.onerror = (event) => reject(event.target.error);
    request.onblocked = () => reject(new Error('IndexedDB blocked — close other tabs using this extension'));
  });
}

/**
 * Save an application snapshot.
 * @param {Object} data - Snapshot data
 * @returns {Promise<number>} - New record ID
 */
export async function saveSnapshot(data) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    const record = {
      timestamp: new Date().toISOString(),
      url: data.url || '',
      company: data.company || 'Unknown Company',
      title: data.title || 'Unknown Role',
      platform: data.platform || 'Unknown',
      score: typeof data.score === 'number' ? data.score : null,
      jdText: (data.jdText || '').slice(0, 20000),   // Cap at 20KB
      resumeSnapshotText: (data.resumeSnapshotText || '').slice(0, 10000),
      analysisResult: data.analysisResult || null,
      tailoredBullets: data.tailoredBullets || [],
      interviewQuestions: data.interviewQuestions || [],
      status: data.status || 'analyzed',  // analyzed | applied | interviewing | rejected | offered
      notes: data.notes || '',
      appliedAt: data.appliedAt || null
    };

    const req = store.add(record);
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
    tx.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Update an existing snapshot by ID.
 * @param {number} id
 * @param {Object} updates - Partial fields to update
 * @returns {Promise<Object>} - Updated record
 */
export async function updateSnapshot(id, updates) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);

    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (!existing) return reject(new Error(`Snapshot ${id} not found`));

      const updated = { ...existing, ...updates };
      const putReq = store.put(updated);
      putReq.onsuccess = () => resolve(updated);
      putReq.onerror = (e) => reject(e.target.error);
    };
    getReq.onerror = (e) => reject(e.target.error);
    tx.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Get all snapshots, sorted by timestamp descending (most recent first).
 * @returns {Promise<Object[]>}
 */
export async function getAllSnapshots() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const results = req.result.sort(
        (a, b) => new Date(b.timestamp) - new Date(a.timestamp)
      );
      resolve(results);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Get a single snapshot by ID.
 * @param {number} id
 * @returns {Promise<Object|null>}
 */
export async function getSnapshot(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Delete a snapshot by ID.
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteSnapshot(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = (e) => reject(e.target.error);
    tx.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Get aggregate statistics about the application history.
 * @returns {Promise<Object>}
 */
export async function getStats() {
  const all = await getAllSnapshots();
  const scored = all.filter(a => typeof a.score === 'number');
  return {
    total: all.length,
    analyzed: all.filter(a => a.status === 'analyzed').length,
    applied: all.filter(a => a.status === 'applied').length,
    interviewing: all.filter(a => a.status === 'interviewing').length,
    offered: all.filter(a => a.status === 'offered').length,
    rejected: all.filter(a => a.status === 'rejected').length,
    avgScore: scored.length
      ? Math.round(scored.reduce((s, a) => s + a.score, 0) / scored.length)
      : null
  };
}

/**
 * Export all snapshots as a JSON string.
 * @returns {Promise<string>}
 */
export async function exportAllAsJSON() {
  const all = await getAllSnapshots();
  return JSON.stringify(all, null, 2);
}

/**
 * Export all snapshots as CSV.
 * @returns {Promise<string>}
 */
export async function exportAllAsCSV() {
  const all = await getAllSnapshots();
  if (all.length === 0) return 'No data';

  const headers = ['ID', 'Date', 'Company', 'Role', 'Platform', 'Score', 'Status', 'URL'];
  const rows = all.map(a => [
    a.id,
    new Date(a.timestamp).toLocaleDateString(),
    `"${(a.company || '').replace(/"/g, '""')}"`,
    `"${(a.title || '').replace(/"/g, '""')}"`,
    a.platform || '',
    a.score ?? '',
    a.status || '',
    `"${(a.url || '').replace(/"/g, '""')}"`
  ].join(','));

  return [headers.join(','), ...rows].join('\n');
}
