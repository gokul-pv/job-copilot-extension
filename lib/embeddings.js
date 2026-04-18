/**
 * Embedding utilities for semantic job matching.
 * Uses Gemini text-embedding-004 for vector generation.
 * Implements cosine similarity and intelligent text chunking.
 */

// Default embedding model — overridden by user's setting in chrome.storage
export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-005';

const GEMINI_EMBED_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Get embedding vector for a piece of text.
 * @param {string} text
 * @param {string} apiKey - Gemini API key
 * @param {string} [model] - Embedding model ID (defaults to text-embedding-005)
 * @returns {Promise<number[]>} - Embedding vector
 */
export async function getEmbedding(text, apiKey, model = DEFAULT_EMBEDDING_MODEL) {
  const url = `${GEMINI_EMBED_BASE}/${model}:embedContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: `models/${model}`,
      content: { parts: [{ text: text.slice(0, 2048) }] } // Model limit
    })
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(`Embedding API error: ${err.error?.message || response.statusText}`);
  }

  const data = await response.json();
  return data.embedding.values;
}

/**
 * Compute cosine similarity between two vectors.
 * @param {number[]} vecA
 * @param {number[]} vecB
 * @returns {number} - Similarity score in [-1, 1]
 */
export function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Chunk text into overlapping segments for better semantic coverage.
 * @param {string} text
 * @param {number} chunkSize - Words per chunk
 * @param {number} overlap - Words of overlap between chunks
 * @returns {string[]}
 */
export function chunkText(text, chunkSize = 400, overlap = 50) {
  if (!text) return [];
  const words = text.split(/\s+/).filter(w => w.length > 0);
  const chunks = [];

  for (let i = 0; i < words.length; i += chunkSize - overlap) {
    const chunk = words.slice(i, i + chunkSize).join(' ');
    if (chunk.split(/\s+/).length >= 15) { // Min 15 words to be meaningful
      chunks.push(chunk);
    }
    if (i + chunkSize >= words.length) break;
  }

  return chunks;
}

/**
 * Find the top-N most semantically similar pairs between JD chunks and resume chunks.
 * Uses batched embedding calls to minimize API requests.
 * @param {string[]} jdChunks
 * @param {string[]} resumeChunks
 * @param {string} apiKey
 * @param {number} topN
 * @param {string} [model] - Embedding model ID
 * @returns {Promise<Array<{jdChunk, resumeChunk, similarity}>>}
 */
export async function findTopMatches(jdChunks, resumeChunks, apiKey, topN = 5, model = DEFAULT_EMBEDDING_MODEL) {
  // Batch all embedding requests
  const allTexts = [...jdChunks, ...resumeChunks];

  // Rate limit: do in small batches to avoid hitting API limits
  const embeddings = [];
  for (let i = 0; i < allTexts.length; i += 3) {
    const batch = allTexts.slice(i, i + 3);
    const batchEmbeddings = await Promise.all(
      batch.map(t => getEmbedding(t, apiKey, model).catch(() => null))
    );
    embeddings.push(...batchEmbeddings);
    // Small delay between batches to be gentle on rate limits
    if (i + 3 < allTexts.length) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }

  const jdEmbeddings = embeddings.slice(0, jdChunks.length);
  const resumeEmbeddings = embeddings.slice(jdChunks.length);

  const matches = [];

  for (let i = 0; i < jdEmbeddings.length; i++) {
    if (!jdEmbeddings[i]) continue;
    for (let j = 0; j < resumeEmbeddings.length; j++) {
      if (!resumeEmbeddings[j]) continue;
      const sim = cosineSimilarity(jdEmbeddings[i], resumeEmbeddings[j]);
      matches.push({
        jdChunk: jdChunks[i],
        resumeChunk: resumeChunks[j],
        similarity: sim
      });
    }
  }

  // Sort by similarity descending and deduplicate resume chunks
  matches.sort((a, b) => b.similarity - a.similarity);

  const seen = new Set();
  const unique = [];
  for (const m of matches) {
    const key = m.resumeChunk.slice(0, 50);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(m);
    }
    if (unique.length >= topN) break;
  }

  return unique;
}

/**
 * Compute an overall semantic similarity score (0-100) between JD and resume.
 * @param {string} jdText
 * @param {string} resumeText
 * @param {string} apiKey
 * @param {string} [model] - Embedding model ID
 * @returns {Promise<number>}
 */
export async function computeOverallSimilarity(jdText, resumeText, apiKey, model = DEFAULT_EMBEDDING_MODEL) {
  try {
    const [jdEmbed, resumeEmbed] = await Promise.all([
      getEmbedding(jdText.slice(0, 2000), apiKey, model),
      getEmbedding(resumeText.slice(0, 2000), apiKey, model)
    ]);
    const sim = cosineSimilarity(jdEmbed, resumeEmbed);
    // Convert from [-1,1] to [0,100]
    return Math.round(((sim + 1) / 2) * 100);
  } catch {
    return 50; // neutral fallback
  }
}
