import DOMPurify from 'isomorphic-dompurify';

/**
 * Display-side sanitiser for Text Area (Rich) values. The API already
 * sanitises the HTML on save (apps/api/src/modules/records/rich-text.ts);
 * this is defence in depth before `dangerouslySetInnerHTML`, with the same
 * allow-list:
 * - tags: p br b strong i em u s ul ol li a h1 h2 h3 blockquote span;
 *   anything else is removed (its text kept; script / style dropped whole);
 * - attributes: only `href` on <a>, with http, https or mailto (no relative or
 *   protocol-relative URLs, no javascript: / data:); every link opens in a new
 *   tab with rel="noopener noreferrer". No attribute on any other tag.
 */
export const RICH_TEXT_ALLOWED_TAGS = [
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'ul',
  'ol',
  'li',
  'a',
  'h1',
  'h2',
  'h3',
  'blockquote',
  'span',
] as const;

const SAFE_HREF = /^(?:https?:|mailto:)/i;

/** Keeps only a safe href on <a> (then adds target / rel); strips every attribute elsewhere. */
function onlySafeLinkAttributes(node: Element) {
  const href = node.tagName === 'A' ? node.getAttribute('href') : null;
  for (const name of node.getAttributeNames()) node.removeAttribute(name);
  if (node.tagName !== 'A') return;
  // Control characters and whitespace can hide a scheme ("java\tscript:").
  // eslint-disable-next-line no-control-regex
  const cleaned = href?.replace(/[\u0000-\u0020\u007F-\u009F]/g, '') ?? '';
  if (href !== null && SAFE_HREF.test(cleaned)) node.setAttribute('href', href.trim());
  node.setAttribute('target', '_blank');
  node.setAttribute('rel', 'noopener noreferrer');
}

export function sanitizeRichTextForDisplay(html: unknown): string {
  if (typeof html !== 'string' || html === '') return '';
  DOMPurify.addHook('afterSanitizeAttributes', onlySafeLinkAttributes);
  try {
    return DOMPurify.sanitize(html, {
      ALLOWED_TAGS: [...RICH_TEXT_ALLOWED_TAGS],
      ALLOWED_ATTR: ['href'],
      ALLOWED_URI_REGEXP: SAFE_HREF,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      KEEP_CONTENT: true,
    });
  } finally {
    DOMPurify.removeHook('afterSanitizeAttributes', onlySafeLinkAttributes);
  }
}
