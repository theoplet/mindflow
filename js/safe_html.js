import DOMPurify from '../vendor/purify.es.js';

// Map files can come from anyone, so their markup must never bring code with it.
const OPTIONS = {
  // KaTeX keeps the LaTeX source in MathML.
  ADD_TAGS: ['semantics', 'annotation'],
  ADD_ATTR: ['contenteditable', 'draggable', 'encoding', 'target'],
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'select', 'textarea', 'dialog', 'audio', 'video'],
  // An ID from a file could pass for one of the app's own controls.
  FORBID_ATTR: ['id', 'name'],
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|blob:|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i
};
// Inline pictures make some texts megabytes long, so the cache is limited by length.
const CACHE_LENGTH = 30_000_000;
const cache = new Map();
let cached = 0;
let moved = false;

if (DOMPurify.isSupported) {
  DOMPurify.addHook('afterSanitizeAttributes', el => {
    // Content stays inside its own node instead of covering the app.
    if (/^(?:fixed|absolute|sticky)$/.test(el.style?.position)) {
      el.style.removeProperty('position');
      moved = true;
    }
  });
}

/** The same markup without anything that can run code. Harmless markup is returned as it is. */
export function safeHTML(html) {
  if (!html || !html.includes('<') || !DOMPurify.isSupported) return html;
  if (cache.has(html)) return cache.get(html);
  moved = false;
  const clean = DOMPurify.sanitize(html, OPTIONS);
  const result = DOMPurify.removed.length || moved ? clean : html;
  cache.set(html, result);
  cached += html.length;
  for (const old of cache.keys()) {
    if (cached <= CACHE_LENGTH) break;
    cache.delete(old);
    cached -= old.length;
  }
  return result;
}
