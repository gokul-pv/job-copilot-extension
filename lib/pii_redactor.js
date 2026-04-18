/**
 * Local PII Redactor
 * Masks sensitive personal data before sending to external APIs.
 * Uses regex patterns for: email, phone (UK/US/intl), UK postcodes,
 * US zip codes, street addresses, LinkedIn URLs, NI numbers, SSNs.
 */

const PII_PATTERNS = [
  // Email addresses
  {
    type: 'email',
    regex: /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Z|a-z]{2,7}\b/g,
    replacement: '[EMAIL]'
  },
  // UK phone numbers (various formats)
  {
    type: 'phone_uk',
    regex: /(?:(?:\+44\s?|0)(?:(?:\d{4}\s?\d{6})|(?:\d{3}\s?\d{3}\s?\d{4})|(?:\d{2}\s?\d{4}\s?\d{4})|(?:\d{10})))/g,
    replacement: '[PHONE]'
  },
  // US/CAN phone numbers
  {
    type: 'phone_us',
    regex: /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g,
    replacement: '[PHONE]'
  },
  // UK postcodes
  {
    type: 'postcode_uk',
    regex: /\b[A-Z]{1,2}\d{1,2}[A-Z]?\s?\d[A-Z]{2}\b/g,
    replacement: '[POSTCODE]'
  },
  // US zip codes (avoid matching years like 2024)
  {
    type: 'zip_us',
    regex: /\b(?!(?:19|20)\d{2}\b)\d{5}(?:[-\s]\d{4})?\b/g,
    replacement: '[ZIP]'
  },
  // LinkedIn profile URLs
  {
    type: 'linkedin',
    regex: /linkedin\.com\/in\/[A-Za-z0-9\-_%]+/g,
    replacement: 'linkedin.com/in/[PROFILE]'
  },
  // Street address patterns (e.g. "42 Baker Street")
  {
    type: 'address',
    regex: /\d+\s+(?:[A-Z][a-z]+\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Place|Pl|Court|Ct|Way|Boulevard|Blvd|Close|Crescent|Terrace|Gardens|Grove)\b/g,
    replacement: '[ADDRESS]'
  },
  // UK National Insurance numbers
  {
    type: 'ni_uk',
    regex: /\b[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]\b/g,
    replacement: '[NI_NUMBER]'
  },
  // US Social Security Numbers
  {
    type: 'ssn',
    regex: /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g,
    replacement: '[SSN]'
  },
  // Date of birth patterns like "DOB: 01/01/1990"
  {
    type: 'dob',
    regex: /(?:DOB|Date of Birth|Born)[:\s]+\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}/gi,
    replacement: '[DOB]'
  }
];

/**
 * Redact PII from text.
 * @param {string} text - Raw text to redact
 * @returns {{ redacted: string, redactionMap: Object }} - Redacted text + restoration map
 */
export function redactPII(text) {
  if (!text || typeof text !== 'string') return { redacted: text, redactionMap: {} };

  let redacted = text;
  const redactionMap = {};

  for (const pattern of PII_PATTERNS) {
    // Reset lastIndex for global regexes
    pattern.regex.lastIndex = 0;
    const matches = redacted.match(pattern.regex) || [];

    for (const match of matches) {
      if (!redactionMap[pattern.replacement]) {
        redactionMap[pattern.replacement] = [];
      }
      if (!redactionMap[pattern.replacement].includes(match)) {
        redactionMap[pattern.replacement].push(match);
      }
    }

    pattern.regex.lastIndex = 0;
    redacted = redacted.replace(pattern.regex, pattern.replacement);
  }

  return { redacted, redactionMap };
}

/**
 * Restore PII in text using the redaction map.
 * @param {string} text
 * @param {Object} redactionMap
 * @returns {string}
 */
export function restorePII(text, redactionMap) {
  if (!text || !redactionMap) return text;

  let restored = text;
  for (const [placeholder, originals] of Object.entries(redactionMap)) {
    if (originals && originals.length > 0) {
      const escaped = placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      restored = restored.replace(new RegExp(escaped, 'g'), originals[0]);
    }
  }
  return restored;
}

/**
 * Check if text contains detectable PII.
 * @param {string} text
 * @returns {boolean}
 */
export function hasPII(text) {
  if (!text) return false;
  return PII_PATTERNS.some(p => {
    p.regex.lastIndex = 0;
    return p.regex.test(text);
  });
}

/**
 * Get a summary of what PII types were found.
 * @param {string} text
 * @returns {string[]} - List of detected PII types
 */
export function detectPIITypes(text) {
  if (!text) return [];
  const found = [];
  for (const pattern of PII_PATTERNS) {
    pattern.regex.lastIndex = 0;
    if (pattern.regex.test(text)) {
      found.push(pattern.type);
    }
    pattern.regex.lastIndex = 0;
  }
  return found;
}
