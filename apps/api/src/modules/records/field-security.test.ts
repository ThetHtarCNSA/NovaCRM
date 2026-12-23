import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptFieldValue, encryptFieldValue, isEncryptedValue } from './field-crypto';
import { sanitizeRichText } from './rich-text';

const KEY = randomBytes(32);
const scope = { tenantId: 't1', fieldId: 'f1' };

describe('encrypted text (AES-256-GCM)', () => {
  it('round-trips and never stores the clear text', () => {
    const stored = encryptFieldValue('4111-1111-1111-1111', scope, KEY);
    expect(isEncryptedValue(stored)).toBe(true);
    expect(stored).not.toContain('4111');
    expect(decryptFieldValue(stored, scope, KEY)).toBe('4111-1111-1111-1111');
    expect(decryptFieldValue(encryptFieldValue('日本語', scope, KEY), scope, KEY)).toBe('日本語');
  });

  it('uses a new IV every time', () => {
    expect(encryptFieldValue('same', scope, KEY)).not.toBe(encryptFieldValue('same', scope, KEY));
  });

  it('refuses another key, another field or tenant, and tampered data', () => {
    const stored = encryptFieldValue('secret', scope, KEY);
    expect(decryptFieldValue(stored, scope, randomBytes(32))).toBeNull();
    expect(decryptFieldValue(stored, { ...scope, fieldId: 'f2' }, KEY)).toBeNull();
    expect(decryptFieldValue(stored, { ...scope, tenantId: 't2' }, KEY)).toBeNull();
    const parts = stored.split(':');
    parts[4] = Buffer.from('tampered').toString('base64url');
    expect(decryptFieldValue(parts.join(':'), scope, KEY)).toBeNull();
    expect(decryptFieldValue('plain text', scope, KEY)).toBeNull();
    expect(decryptFieldValue(42, scope, KEY)).toBeNull();
  });
});

describe('sanitizeRichText', () => {
  it('keeps allowed formatting', () => {
    const html = '<p><b>太字</b> <em>i</em></p><ul><li>a</li></ul><h2>見出し</h2><br />';
    expect(sanitizeRichText(html)).toBe(
      '<p><b>太字</b> <em>i</em></p><ul><li>a</li></ul><h2>見出し</h2><br />',
    );
  });

  it('removes scripts, event handlers, styles and unknown tags', () => {
    expect(sanitizeRichText('<p onclick="x()">hi<script>alert(1)</script></p>')).toBe('<p>hi</p>');
    expect(sanitizeRichText('<img src=x onerror=alert(1)><div>text</div>')).toBe('text');
    expect(sanitizeRichText('<style>p{}</style><iframe src="https://x"></iframe>ok')).toBe('ok');
    expect(sanitizeRichText('<p style="color:red" class="c">x</p>')).toBe('<p>x</p>');
  });

  it('allows no attribute on span', () => {
    expect(sanitizeRichText('<span style="color:red" title="t" class="c" id="i">x</span>')).toBe(
      '<span>x</span>',
    );
  });

  it('links: http(s)/mailto only and always rel="noopener noreferrer"', () => {
    expect(
      sanitizeRichText('<a href="https://example.jp" target="_blank" rel="opener">x</a>'),
    ).toBe('<a href="https://example.jp" rel="noopener noreferrer">x</a>');
    expect(sanitizeRichText('<a href="mailto:a@example.jp">m</a>')).toBe(
      '<a href="mailto:a@example.jp" rel="noopener noreferrer">m</a>',
    );
    expect(sanitizeRichText('<a href="javascript:alert(1)">x</a>')).toBe(
      '<a rel="noopener noreferrer">x</a>',
    );
    expect(sanitizeRichText('<a href="//evil.example">x</a>')).toBe(
      '<a rel="noopener noreferrer">x</a>',
    );
    expect(sanitizeRichText('<a href="JaVaScRiPt:alert(1)" onmouseover="x">y</a>')).toBe(
      '<a rel="noopener noreferrer">y</a>',
    );
  });
});
