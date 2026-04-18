/**
 * GitHub profile & repository parser.
 * Fetches pinned/top repos, READMEs, and language stats.
 * Unauthenticated: 60 req/hr. Authenticated: 5000 req/hr.
 */

const GITHUB_API = 'https://api.github.com';

/**
 * Parse a GitHub profile URL or username and fetch top repos.
 * @param {string} usernameOrUrl - GitHub profile URL or bare username
 * @param {string|null} token - Optional GitHub personal access token
 * @returns {Promise<Object>} - Structured profile with repos
 */
export async function parseGitHubProfile(usernameOrUrl, token = null) {
  const username = extractUsername(usernameOrUrl);
  if (!username) throw new Error(`Could not extract username from: ${usernameOrUrl}`);

  const headers = buildHeaders(token);

  // Parallel fetch: user profile + repos
  const [userRes, reposRes] = await Promise.all([
    fetch(`${GITHUB_API}/users/${username}`, { headers }),
    fetch(`${GITHUB_API}/users/${username}/repos?sort=updated&per_page=30&type=public`, { headers })
  ]);

  if (!userRes.ok) {
    const err = await userRes.json().catch(() => ({}));
    if (userRes.status === 404) throw new Error(`GitHub user "${username}" not found.`);
    if (userRes.status === 403) throw new Error('GitHub API rate limit exceeded. Try adding a GitHub token.');
    throw new Error(`GitHub API error: ${err.message || userRes.statusText}`);
  }

  const [user, repos] = await Promise.all([userRes.json(), reposRes.json()]);

  // Sort repos by stars (then forks as tiebreaker), take top 5
  const topRepos = (Array.isArray(repos) ? repos : [])
    .filter(r => !r.fork) // Exclude forks
    .sort((a, b) => (b.stargazers_count + b.forks_count * 0.5) - (a.stargazers_count + a.forks_count * 0.5))
    .slice(0, 5);

  // Enrich each repo with README + languages
  const enrichedResults = await Promise.allSettled(
    topRepos.map(repo => enrichRepo(repo, username, headers))
  );

  const enrichedRepos = enrichedResults
    .filter(r => r.status === 'fulfilled')
    .map(r => r.value);

  return {
    username,
    name: user.name || username,
    bio: user.bio || '',
    location: user.location || '',
    company: user.company || '',
    blog: user.blog || '',
    publicRepos: user.public_repos,
    followers: user.followers,
    profileUrl: user.html_url,
    avatarUrl: user.avatar_url,
    repos: enrichedRepos,
    parsedAt: new Date().toISOString()
  };
}

/**
 * Enrich a single repo with README content + language breakdown.
 */
async function enrichRepo(repo, username, headers) {
  const [languagesRes, readmeRes] = await Promise.allSettled([
    fetch(`${GITHUB_API}/repos/${username}/${repo.name}/languages`, { headers }),
    fetch(`${GITHUB_API}/repos/${username}/${repo.name}/readme`, {
      headers: { ...headers, 'Accept': 'application/vnd.github.raw+json' }
    })
  ]);

  let languages = {};
  if (languagesRes.status === 'fulfilled' && languagesRes.value.ok) {
    languages = await languagesRes.value.json();
  }

  let readmeSummary = '';
  if (readmeRes.status === 'fulfilled' && readmeRes.value.ok) {
    const raw = await readmeRes.value.text();
    readmeSummary = cleanMarkdown(raw).slice(0, 1000);
  }

  const topLanguages = Object.entries(languages)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6)
    .map(([lang]) => lang);

  return {
    name: repo.name,
    description: repo.description || '',
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    topics: repo.topics || [],
    languages: topLanguages,
    htmlUrl: repo.html_url,
    defaultBranch: repo.default_branch,
    createdAt: repo.created_at,
    updatedAt: repo.updated_at,
    readmeSummary,
    isArchived: repo.archived
  };
}

/**
 * Strip markdown formatting from README for clean text.
 */
function cleanMarkdown(md) {
  return md
    .replace(/^#{1,6}\s+/gm, '')           // Headers
    .replace(/\*\*(.+?)\*\*/g, '$1')        // Bold
    .replace(/__(.+?)__/g, '$1')            // Bold alt
    .replace(/\*(.+?)\*/g, '$1')            // Italic
    .replace(/_(.+?)_/g, '$1')              // Italic alt
    .replace(/```[\s\S]*?```/g, '')         // Code blocks
    .replace(/`(.+?)`/g, '$1')              // Inline code
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Links
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')   // Images
    .replace(/^\s*[-*+]\s+/gm, '')          // List items
    .replace(/^\s*\d+\.\s+/gm, '')          // Numbered lists
    .replace(/>\s+/g, '')                   // Blockquotes
    .replace(/\n{3,}/g, '\n\n')             // Excess newlines
    .trim();
}

/**
 * Extract username from various GitHub URL formats.
 */
function extractUsername(input) {
  if (!input || typeof input !== 'string') return null;
  input = input.trim();

  // Full URL formats
  const urlPatterns = [
    /github\.com\/([A-Za-z0-9][A-Za-z0-9\-]{0,38})\/?$/,
    /github\.com\/([A-Za-z0-9][A-Za-z0-9\-]{0,38})(?:\/|$)/
  ];

  for (const pattern of urlPatterns) {
    const match = input.match(pattern);
    if (match) return match[1];
  }

  // Plain username (alphanumeric + hyphens, GitHub rules)
  if (/^[A-Za-z0-9][A-Za-z0-9\-]{0,38}$/.test(input)) {
    return input;
  }

  return null;
}

function buildHeaders(token) {
  const headers = {
    'Accept': 'application/vnd.github.v3+json',
    'User-Agent': 'JobCopilot-Extension/1.0'
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Convert GitHub profile data to a concise text summary for prompts.
 * @param {Object} githubData
 * @returns {string}
 */
export function summarizeGitHubForPrompt(githubData) {
  if (!githubData) return 'GitHub profile: Not provided';

  const repoLines = githubData.repos.map((r, i) =>
    `${i + 1}. **${r.name}** (⭐${r.stars}): ${r.description || 'No description'}
   Languages: ${r.languages.join(', ') || 'N/A'} | Topics: ${r.topics.slice(0, 5).join(', ') || 'N/A'}
   ${r.readmeSummary ? `Summary: ${r.readmeSummary.slice(0, 300)}` : ''}`
  ).join('\n\n');

  return `GitHub: ${githubData.name} (@${githubData.username}) | ${githubData.publicRepos} public repos | ${githubData.followers} followers
Bio: ${githubData.bio || 'N/A'} | Location: ${githubData.location || 'N/A'}

Top Projects:
${repoLines}`;
}
