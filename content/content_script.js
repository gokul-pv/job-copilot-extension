/**
 * JobCopilot Content Script
 * Self-contained (no ES module imports — runs in isolated world).
 * Responsibilities:
 *   1. Detect job pages and scrape JD data
 *   2. Send JD to service worker
 *   3. Inject Smart-Paste buttons on application form fields
 *   4. Handle SPA navigation (LinkedIn, etc.)
 */

(function () {
  'use strict';

  // ─── Site-Specific Scrapers ──────────────────────────────────────────────────

  function getText(selectors, attr) {
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el) {
          if (attr) return (el.getAttribute(attr) || '').trim();
          const text = (el.innerText || el.textContent || '').trim();
          if (text.length > 1) return text;
        }
      } catch (_) {}
    }
    return '';
  }

  function scrapeLinkedIn() {
    return {
      title: getText(['.job-details-jobs-unified-top-card__job-title h1', '.t-24.t-bold.inline', 'h1[class*="job-title"]', 'h1']),
      company: getText(['.job-details-jobs-unified-top-card__company-name a', '.jobs-unified-top-card__company-name a', '[class*="company-name"]']),
      location: getText(['.job-details-jobs-unified-top-card__primary-description-without-modal', '.jobs-unified-top-card__bullet', '[class*="workplace-type"]']),
      salary: getText(['.job-details-jobs-unified-top-card__salary-info', '.compensation__salary', '[class*="salary"]']),
      description: getText(['#job-details', '.jobs-description__content', '.job-view-layout .mt4', '[class*="description__content"]']),
      aboutCompany: getText(['.jobs-company__company-description', '.job-details-about-the-company-module__about-the-company', '[class*="about-company"]']),
      applyUrl: window.location.href,
      platform: 'LinkedIn'
    };
  }

  function scrapeGlassdoor() {
    return {
      title: getText(['[data-test="job-title"]', '.job-title', 'h1[class*="title"]', 'h1']),
      company: getText(['[data-test="employer-name"]', '.employerName', '[class*="employer-name"]']),
      location: getText(['[data-test="location"]', '.location', '[class*="location"]']),
      salary: getText(['[data-test="detailSalary"]', '[class*="salary"]', '.salaryEstimate']),
      description: getText(['[data-test="jobDescriptionContent"]', '#JobDescriptionContainer', '.desc', '[class*="description"]']),
      aboutCompany: getText(['.AboutSection', '[data-test="about-section"]', '[class*="about"]']),
      applyUrl: window.location.href,
      platform: 'Glassdoor'
    };
  }

  function scrapeGreenhouse() {
    return {
      title: getText(['h1.app-title', '.job-post-name', 'h1']),
      company: getText(['.company-name', 'header .name', 'title']),
      location: getText(['.location', '.job-post-location', '[class*="location"]']),
      salary: getText(['.salary', '.compensation', '[class*="compensation"]']),
      description: getText(['#content .job-post-content', '.job-post-description', '#job-description', '#content']),
      aboutCompany: getText(['.company-description', '[class*="about-company"]']),
      applyUrl: window.location.href,
      platform: 'Greenhouse'
    };
  }

  function scrapeLever() {
    return {
      title: getText(['.posting-headline h2', 'h2.posting-name', 'h2', 'h1']),
      company: getText(['.main-header-logo img'], 'alt'),
      location: getText(['.posting-categories .location', '.workplaceTypes', '[class*="location"]']),
      salary: getText(['.compensation-range', '[class*="compensation"]']),
      description: getText(['.posting-description', '.posting-content', '#content']),
      aboutCompany: getText(['.posting-headline + div', '[class*="about"]']),
      applyUrl: window.location.href,
      platform: 'Lever'
    };
  }

  function scrapeIndeed() {
    return {
      title: getText(['.jobsearch-JobInfoHeader-title', '[data-testid="jobsearch-JobInfoHeader-title"]', 'h1']),
      company: getText(['[data-company-name="true"]', '.jobsearch-InlineCompanyRating-companyName', '[data-testid="inlineHeader-companyName"]']),
      location: getText(['[data-testid="job-location"]', '.jobsearch-JobInfoHeader-subtitle div:last-child']),
      salary: getText(['[class*="salary"]', '[data-testid="attribute_snippet_testid"]']),
      description: getText(['#jobDescriptionText', '.jobsearch-jobDescriptionText']),
      aboutCompany: getText(['#companyInfoSection', '.jobsearch-CompanyInfoContainer']),
      applyUrl: window.location.href,
      platform: 'Indeed'
    };
  }

  function scrapeGeneric() {
    const main = document.querySelector('main, article, [role="main"], #content, .content, .job-description');
    return {
      title: getText(['h1', 'h2', 'title']),
      company: getText(['.company', '.employer', '[itemprop="hiringOrganization"]', '[class*="company"]']),
      location: getText(['.location', '.job-location', '[itemprop="jobLocation"]', '[class*="location"]']),
      salary: getText(['.salary', '[class*="salary"]', '[class*="compensation"]']),
      description: (main ? main.innerText : document.body?.innerText || '').slice(0, 6000),
      aboutCompany: getText(['[class*="about-company"]', '[class*="company-description"]']),
      applyUrl: window.location.href,
      platform: 'Generic'
    };
  }

  function scrapeJobPage() {
    const h = window.location.hostname;
    if (h.includes('linkedin.com')) return scrapeLinkedIn();
    if (h.includes('glassdoor.com')) return scrapeGlassdoor();
    if (h.includes('greenhouse.io')) return scrapeGreenhouse();
    if (h.includes('lever.co')) return scrapeLever();
    if (h.includes('indeed.com')) return scrapeIndeed();
    return scrapeGeneric();
  }

  function isJobPage() {
    const h = window.location.hostname;
    const knownPlatforms = ['linkedin.com', 'glassdoor.com', 'greenhouse.io', 'lever.co', 'workday.com', 'indeed.com', 'ashbyhq.com', 'workable.com', 'smartrecruiters.com', 'recruitee.com'];
    if (knownPlatforms.some(p => h.includes(p))) return true;
    const urlHints = /\/(job|jobs|career|careers|apply|opening|position|role|vacancy)\//i.test(window.location.pathname);
    const titleHints = /\b(engineer|developer|manager|analyst|designer|scientist|researcher|lead|head of|director)\b/i.test(document.title);
    return urlHints || titleHints;
  }

  // ─── Form Field Detection for Smart-Paste ───────────────────────────────────

  function detectFormFields() {
    const fields = [];
    const openEndedKeywords = ['why', 'what', 'how', 'tell us', 'describe', 'explain',
      'share', 'cover letter', 'cover_letter', 'about yourself', 'motivation',
      'interest', 'passionate', 'experience with', 'challenge', 'achievement'];

    function findLabel(el) {
      if (el.id) {
        const lb = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lb) return (lb.innerText || lb.textContent || '').trim();
      }
      const aria = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (aria && aria.length > 3) {
        if (el.getAttribute('aria-labelledby')) {
          const ref = document.getElementById(aria);
          if (ref) return (ref.innerText || ref.textContent || '').trim();
        }
        return aria;
      }
      if (el.placeholder && el.placeholder.length > 5) return el.placeholder;
      const parent = el.closest('div, section, fieldset');
      if (parent) {
        const lb = parent.querySelector('label, .label, .field-label, legend, h3, h4');
        if (lb && lb !== el) return (lb.innerText || lb.textContent || '').trim();
      }
      return '';
    }

    function isOpenEnded(label) {
      const l = label.toLowerCase();
      return openEndedKeywords.some(k => l.includes(k));
    }

    // Textareas (most likely open-ended)
    document.querySelectorAll('textarea').forEach(el => {
      if (el.dataset.jcInjected) return;
      const label = findLabel(el);
      if (label && label.length > 5) {
        fields.push({ element: el, label, type: 'textarea' });
      }
    });

    // Text inputs (only if clearly open-ended)
    document.querySelectorAll('input[type="text"], input:not([type])').forEach(el => {
      if (el.dataset.jcInjected) return;
      const label = findLabel(el);
      if (label && isOpenEnded(label)) {
        fields.push({ element: el, label, type: 'text' });
      }
    });

    return fields;
  }

  // ─── Smart-Paste Button Injection ───────────────────────────────────────────

  function injectSmartPasteButtons(jdData) {
    const fields = detectFormFields();

    fields.forEach(({ element, label }) => {
      if (element.dataset.jcInjected) return;
      element.dataset.jcInjected = 'true';

      const btn = document.createElement('button');
      btn.className = 'jc-smart-paste-btn';
      btn.type = 'button';
      btn.setAttribute('data-jc-label', label.slice(0, 50));
      btn.innerHTML = `<span class="jc-btn-icon">✨</span><span class="jc-btn-text">Smart Fill</span>`;
      btn.title = `JobCopilot: AI-generate answer for "${label.slice(0, 60)}"`;

      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();

        btn.innerHTML = `<span class="jc-btn-icon jc-spin">⟳</span><span class="jc-btn-text">Generating...</span>`;
        btn.disabled = true;
        btn.classList.add('jc-loading');

        try {
          const response = await chrome.runtime.sendMessage({
            type: 'SMART_PASTE',
            payload: {
              question: label,
              company: jdData.company,
              jobTitle: jdData.title,
              aboutCompany: jdData.aboutCompany
            }
          });

          if (response?.error) throw new Error(response.error);
          if (response?.answer) {
            element.value = response.answer;
            element.dispatchEvent(new Event('input', { bubbles: true }));
            element.dispatchEvent(new Event('change', { bubbles: true }));
            element.focus();
            btn.innerHTML = `<span class="jc-btn-icon">✅</span><span class="jc-btn-text">Filled!</span>`;
            btn.classList.remove('jc-loading');
            btn.classList.add('jc-success');
            setTimeout(() => {
              btn.innerHTML = `<span class="jc-btn-icon">✨</span><span class="jc-btn-text">Smart Fill</span>`;
              btn.disabled = false;
              btn.classList.remove('jc-success');
            }, 3000);
          }
        } catch (err) {
          btn.innerHTML = `<span class="jc-btn-icon">⚠️</span><span class="jc-btn-text">Error</span>`;
          btn.title = err.message;
          btn.classList.remove('jc-loading');
          btn.classList.add('jc-error');
          setTimeout(() => {
            btn.innerHTML = `<span class="jc-btn-icon">✨</span><span class="jc-btn-text">Smart Fill</span>`;
            btn.disabled = false;
            btn.classList.remove('jc-error');
          }, 3000);
        }
      });

      // Insert button after the field
      const wrapper = document.createElement('div');
      wrapper.className = 'jc-smart-paste-wrapper';
      element.parentNode?.insertBefore(wrapper, element.nextSibling);
      wrapper.appendChild(btn);
    });
  }

  // ─── Main Extraction Flow ────────────────────────────────────────────────────

  let hasExtracted = false;

  function extractAndSend() {
    if (hasExtracted) return;
    if (!isJobPage()) return;

    const jdData = scrapeJobPage();
    // Only send if we got meaningful data
    if (!jdData.description || jdData.description.length < 50) return;

    hasExtracted = true;

    chrome.runtime.sendMessage({ type: 'JD_EXTRACTED', payload: jdData }, (response) => {
      if (chrome.runtime.lastError) {
        console.warn('[JobCopilot] Send failed:', chrome.runtime.lastError.message);
        hasExtracted = false;
      }
    });

    // Inject smart-paste buttons after short delay (form fields may load later)
    setTimeout(() => injectSmartPasteButtons(jdData), 2500);
    setTimeout(() => injectSmartPasteButtons(jdData), 5000); // second pass for lazy-loaded forms
  }

  // Initial run
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(extractAndSend, 1800));
  } else {
    setTimeout(extractAndSend, 1800);
  }

  // SPA navigation detection (LinkedIn, etc.)
  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      hasExtracted = false;
      setTimeout(extractAndSend, 2200);
    }
  }).observe(document, { subtree: true, childList: true });

  // Listen for messages from side panel
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'SCRAPE_NOW') {
      hasExtracted = false;
      extractAndSend();
      sendResponse({ success: true });
    }
    if (message.type === 'INJECT_SMART_PASTE') {
      const jdData = scrapeJobPage();
      setTimeout(() => injectSmartPasteButtons(jdData), 500);
      sendResponse({ success: true });
    }
  });

})();
