import sanitizeHtml from 'sanitize-html';

/**
 * Text Area (Rich) values are sanitised on save with an allow-list, before
 * the length check (the stored, sanitised HTML is what counts):
 * - tags: p br b strong i em u s ul ol li a h1 h2 h3 blockquote span;
 *   anything else is removed (its text kept; script / style dropped whole);
 * - attributes: only `href` on <a> (http, https, mailto; no protocol-relative
 *   URLs), which always gets rel="noopener noreferrer"; no attribute at all
 *   on <span> or any other tag (no style, class, on* handlers).
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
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
  ],
  allowedAttributes: { a: ['href', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    // Replaces whatever rel / target the user sent.
    a: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...(attribs.href !== undefined && { href: attribs.href }),
        rel: 'noopener noreferrer',
      },
    }),
  },
};

export function sanitizeRichText(html: string): string {
  return sanitizeHtml(html, OPTIONS);
}
