import { describe, expect, it } from 'vitest';
import { sanitizeRichTextForDisplay } from '../lib/rich-text';

describe('sanitizeRichTextForDisplay', () => {
  it('keeps the allowed formatting', () => {
    const html =
      '<h1>T</h1><p><b>b</b> <strong>s</strong> <i>i</i> <em>e</em> <u>u</u> <s>x</s><br></p>' +
      '<ul><li>a</li></ul><ol><li>b</li></ol><blockquote>q</blockquote><h2>2</h2><h3>3</h3><span>sp</span>';
    expect(sanitizeRichTextForDisplay(html)).toBe(html);
  });

  it('drops <script> and <style> with their content', () => {
    expect(sanitizeRichTextForDisplay('<p>ok</p><script>alert(1)</script><style>p{}</style>')).toBe(
      '<p>ok</p>',
    );
  });

  it('removes event handlers (onerror) and the tags outside the allow-list', () => {
    const out = sanitizeRichTextForDisplay('<img src=x onerror="alert(1)"><p onclick="x()">t</p>');
    expect(out).toBe('<p>t</p>');
    expect(out).not.toMatch(/onerror|onclick|<img/);
  });

  it('keeps the text of other tags but none of their attributes', () => {
    expect(
      sanitizeRichTextForDisplay(
        '<div class="a" style="color:red"><span style="x" class="y" data-a="1">t</span></div>',
      ),
    ).toBe('<span>t</span>');
  });

  it('blocks javascript:, data: and relative / protocol-relative links', () => {
    for (const href of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      ' javascript:alert(1)',
      'java\tscript:alert(1)',
      '&#106;avascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example.com',
      '/relative',
    ]) {
      const out = sanitizeRichTextForDisplay(`<a href="${href}">x</a>`);
      expect(out, href).toBe('<a target="_blank" rel="noopener noreferrer">x</a>');
    }
  });

  it('opens http(s) and mailto links in a new tab with rel="noopener noreferrer"', () => {
    expect(
      sanitizeRichTextForDisplay(
        '<a href="https://example.com/a?b=1" target="_self" rel="opener" onclick="x()">x</a>',
      ),
    ).toBe('<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">x</a>');
    expect(sanitizeRichTextForDisplay('<a href="mailto:a@example.jp">m</a>')).toBe(
      '<a href="mailto:a@example.jp" target="_blank" rel="noopener noreferrer">m</a>',
    );
  });

  it('does not let href appear on other tags', () => {
    expect(sanitizeRichTextForDisplay('<span href="https://a.example">t</span>')).toBe(
      '<span>t</span>',
    );
  });

  it('gives "" for blank and non-string values', () => {
    expect(sanitizeRichTextForDisplay('')).toBe('');
    expect(sanitizeRichTextForDisplay(null)).toBe('');
    expect(sanitizeRichTextForDisplay(42)).toBe('');
  });
});
