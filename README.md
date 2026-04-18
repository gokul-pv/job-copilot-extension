<div align="center">

<img src="assets/icon128.png" width="96" alt="JobCopilot Logo">

# JobCopilot — AI Career Strategist

**A premium Chrome extension that turns any job posting into a personalised strategic command centre.**

[![Chrome Extension](https://img.shields.io/badge/Chrome-Extension-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-6366F1)](https://developer.chrome.com/docs/extensions/mv3/)
[![Gemini API](https://img.shields.io/badge/Powered%20by-Gemini%20AI-8B5CF6?logo=google&logoColor=white)](https://aistudio.google.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981.svg)](LICENSE)

</div>

---

## ✨ What It Does

JobCopilot automatically analyses job postings on LinkedIn, Glassdoor, Greenhouse, Lever, and more — giving you an AI-powered strategic readout right in Chrome's native side panel.

| Feature | Description |
|---|---|
| **🎯 Fit Score** | 0-100 animated gauge with breakdown across 5 dimensions |
| **🔍 Match & Gap Analysis** | What you have, what's missing, and how to close the gap |
| **✏️ Tailored Bullets** | 3 resume bullets rewritten specifically for the JD |
| **🎤 Interview Questions** | Expert questions to ask the interviewer, with research basis |
| **📋 Smart Autofill** | ✨ Smart Fill buttons injected on application forms |
| **💾 Application Vault** | IndexedDB history of all analysed jobs with export to JSON/CSV |
| **🔒 PII Redaction** | Email, phone, address masked before any data leaves your browser |

---

## 🚀 Quick Start

### 1. Install (Developer Mode)

```bash
# Clone the repo
git clone https://github.com/gokul-pv/job-copilot-extension.git
cd job-copilot-extension
```

1. Open Chrome → `chrome://extensions/`
2. Enable **Developer Mode** (top-right toggle)
3. Click **Load unpacked** → select the `job-copilot-extension/` folder
4. The ⚙️ Settings page opens automatically on first install

### 2. Configure

| Setting | Where | Required? |
|---|---|---|
| Gemini API Key | Settings → API Keys | ✅ Required |
| Resume PDF | Settings → Resume | ✅ Required |
| GitHub Profile URL | Settings → GitHub | Optional |
| Career Preferences | Settings → Preferences | Optional |
| SerpAPI Key (web search) | Settings → API Keys | Optional |

> **Get a free Gemini API key** at [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)

### 3. Analyse a Job

1. Navigate to any job posting (LinkedIn, Glassdoor, Greenhouse, Lever, Indeed, etc.)
2. Click the 🚀 **JobCopilot icon** in your Chrome toolbar
3. Click **Open Analysis Panel** → the side panel opens on the right
4. Click **⚡ Analyse This Job**

---

## 🔒 Privacy & Security

**Your data never leaves your browser to any JobCopilot server** — there is no backend.

| Data | Storage | Notes |
|---|---|---|
| API Keys | `chrome.storage.local` | Never sent anywhere except the AI provider |
| Resume text | `chrome.storage.local` | Raw PDF is never stored; only extracted text |
| PII (email/phone/address) | Redacted locally | Masked before any API call |
| Job analysis history | `IndexedDB` | Local-only; exportable as JSON/CSV |
| GitHub data | `chrome.storage.local` | Fetched directly from GitHub API |

---

## 🏗️ Architecture

```
job-copilot-extension/
├── manifest.json                    # MV3 manifest — permissions, icons, SW
│
├── background/
│   └── service_worker.js            # Brain: Gemini API, message routing, workflows
│
├── content/
│   ├── content_script.js            # Job scraping + Smart-Fill button injection
│   └── content_style.css            # Smart-Fill button styles
│
├── sidepanel/                       # Main dashboard (Chrome native side panel)
│   ├── sidepanel.html               # 4-tab layout: Fit / Bullets / Interview / Autofill
│   ├── sidepanel.css
│   └── sidepanel.js
│
├── popup/                           # Toolbar popup (quick status + navigation)
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
│
├── settings/                        # Onboarding & configuration
│   ├── settings.html                # Resume upload, GitHub, API keys, preferences
│   ├── settings.css
│   └── settings.js
│
├── vault/                           # Application history browser
│   ├── vault.html                   # Filterable/sortable table + detail modal
│   ├── vault.css
│   └── vault.js
│
├── lib/                             # Shared utility modules
│   ├── pii_redactor.js              # Regex-based PII masking (email/phone/address)
│   ├── embeddings.js                # Gemini text-embedding + cosine similarity
│   ├── github_parser.js             # GitHub REST API profile parser
│   └── indexeddb.js                 # Application snapshot CRUD (IndexedDB)
│
└── assets/
    ├── icon16.png
    ├── icon32.png
    ├── icon48.png
    └── icon128.png
```

### Message Flow

```
Job Page (content_script.js)
    │  JD_EXTRACTED / EXTRACT_RESUME / SMART_PASTE
    ▼
Service Worker (background/service_worker.js)
    │  callGemini() / findTopMatches() / redactPII()
    ▼
Side Panel / Popup / Settings / Vault
    │  chrome.storage.local / IndexedDB
    ▼
User sees results
```

---

## 🌐 Supported Job Boards

| Platform | Status |
|---|---|
| LinkedIn | ✅ |
| Glassdoor | ✅ |
| Greenhouse | ✅ |
| Lever | ✅ |
| Indeed | ✅ |
| Workday | ✅ |
| Ashby | ✅ |
| Workable | ✅ |
| SmartRecruiters | ✅ |
| Recruitee | ✅ |
| Any job page | ✅ (generic fallback) |

---

## 🛠️ Development

No build step required — pure HTML/CSS/JS with ES Modules.

```bash
# After any code change:
# 1. Go to chrome://extensions/
# 2. Click the ↺ refresh button on JobCopilot
# 3. Right-click the extension icon → Inspect popup (for popup debugging)
# 4. chrome://extensions → Service Worker → Inspect (for SW logs)
```

### Tech Stack

| Layer | Technology |
|---|---|
| Extension API | Chrome MV3, `sidePanel`, `scripting`, `storage` |
| AI — Generation | Gemini 2.5 Flash  (via REST API) |
| AI — Embeddings | `text-embedding-005` (cosine similarity) |
| AI — PDF Parsing | Gemini multimodal `inlineData` (PDF → JSON) |
| Storage | `chrome.storage.local` + IndexedDB |
| UI | Vanilla HTML/CSS/JS (no framework, no build step) |
| Fonts | Inter (Google Fonts) |

---

## 🤝 Contributing

1. Fork the repo
2. Create a feature branch: `git checkout -b feat/your-feature`
3. Commit with a clear message: `git commit -m "feat: add X"`
4. Push and open a Pull Request


---

## 📄 License

MIT © [gokul-pv](https://github.com/gokul-pv)
