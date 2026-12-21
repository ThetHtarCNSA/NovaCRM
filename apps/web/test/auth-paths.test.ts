import { describe, expect, it } from 'vitest';
import { HOME_PATH, isPublicPath, loginPathFor, safeNextPath } from '../lib/auth-paths';

describe('isPublicPath', () => {
  it('allows only the login page', () => {
    expect(isPublicPath('/login')).toBe(true);
    expect(isPublicPath('/login/')).toBe(true);
    expect(isPublicPath('/home')).toBe(false);
    expect(isPublicPath('/')).toBe(false);
    expect(isPublicPath('/loginx')).toBe(false);
  });
});

describe('safeNextPath', () => {
  it('keeps app paths with query and hash', () => {
    expect(safeNextPath('/home')).toBe('/home');
    expect(safeNextPath('/objects/Account?view=all#top')).toBe('/objects/Account?view=all#top');
  });

  it('falls back to home for missing or non-string values', () => {
    expect(safeNextPath(undefined)).toBe(HOME_PATH);
    expect(safeNextPath(null)).toBe(HOME_PATH);
    expect(safeNextPath('')).toBe(HOME_PATH);
    expect(safeNextPath(['/a', '/b'])).toBe(HOME_PATH);
  });

  it('blocks open redirects', () => {
    for (const evil of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      'javascript:alert(1)',
      '/\t/evil.example',
      '/\n/evil.example',
    ]) {
      expect(safeNextPath(evil), evil).toBe(HOME_PATH);
    }
  });

  it('does not loop back to the login page or the locale root', () => {
    expect(safeNextPath('/login')).toBe(HOME_PATH);
    expect(safeNextPath('/login?next=/home')).toBe(HOME_PATH);
    expect(safeNextPath('/')).toBe(HOME_PATH);
  });

  it('rejects overly long values', () => {
    expect(safeNextPath(`/${'a'.repeat(3000)}`)).toBe(HOME_PATH);
  });
});

describe('loginPathFor', () => {
  it('adds an encoded next parameter', () => {
    expect(loginPathFor('/objects/Account?view=all')).toBe(
      '/login?next=%2Fobjects%2FAccount%3Fview%3Dall',
    );
  });

  it('omits next for home and the locale root', () => {
    expect(loginPathFor('/home')).toBe('/login');
    expect(loginPathFor('/')).toBe('/login');
  });
});
