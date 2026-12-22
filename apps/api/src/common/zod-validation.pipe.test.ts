import { createObjectSchema, loginRequestSchema } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import { toErrorBody } from './api-exception.filter';
import { AppError } from './app-error';
import { isJsonContentType } from './json-content-type.middleware';
import { ZodValidationPipe } from './zod-validation.pipe';

const pipe = new ZodValidationPipe(loginRequestSchema);

function errorOf(body: unknown): AppError {
  try {
    pipe.transform(body);
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected a validation error');
}

describe('ZodValidationPipe', () => {
  it('returns parsed data', () => {
    expect(pipe.transform({ email: 'a@b.jp', password: 'x' })).toEqual({
      email: 'a@b.jp',
      password: 'x',
      rememberMe: false,
    });
  });

  it('maps zod issues to field error codes', () => {
    const error = errorOf({ email: 'bad', password: 'x'.repeat(300), rememberMe: 1, extra: true });
    expect(error.status).toBe(400);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.fieldErrors).toEqual(
      expect.arrayContaining([
        { path: 'email', code: 'FIELD_INVALID_EMAIL' },
        { path: 'password', code: 'FIELD_TOO_LONG', params: { max: 256 } },
        { path: 'rememberMe', code: 'FIELD_INVALID_TYPE' },
        { path: 'extra', code: 'FIELD_UNKNOWN' },
      ]),
    );
  });

  it('reports missing and empty fields as required', () => {
    expect(errorOf({ email: '   ' }).fieldErrors).toEqual([
      { path: 'email', code: 'FIELD_REQUIRED' },
      { path: 'password', code: 'FIELD_REQUIRED' },
    ]);
  });
});

describe('ZodValidationPipe with shared error codes', () => {
  it('uses the code a shared schema puts in the issue params', () => {
    const objectPipe = new ZodValidationPipe(createObjectSchema);
    let error: unknown;
    try {
      objectPipe.transform({
        apiName: 'Bad__Name',
        labelJa: 'a',
        labelEn: 'a',
        pluralJa: 'a',
        pluralEn: 'a',
        color: 'red',
      });
    } catch (e) {
      error = e;
    }
    expect((error as AppError).fieldErrors).toEqual([
      { path: 'apiName', code: 'FIELD_API_NAME_INVALID' },
      { path: 'color', code: 'FIELD_INVALID_COLOR' },
    ]);
  });
});

describe('toErrorBody', () => {
  it('builds { code, message: { ja, en }, details } with field errors and extra details', () => {
    const body = toErrorBody(
      new AppError(400, 'VALIDATION_FAILED', {}, [{ path: 'email', code: 'FIELD_REQUIRED' }], {
        settings: ['allowReports'],
      }),
    );
    expect(body).toEqual({
      code: 'VALIDATION_FAILED',
      message: { ja: '入力内容に誤りがあります。', en: 'Some fields are invalid.' },
      details: {
        settings: ['allowReports'],
        fields: [
          {
            path: 'email',
            code: 'FIELD_REQUIRED',
            message: { ja: '必須項目です。', en: 'This field is required.' },
          },
        ],
      },
    });
  });

  it('uses details: null when there is nothing more to say', () => {
    expect(toErrorBody(new AppError(404, 'NOT_FOUND')).details).toBeNull();
  });
});

describe('isJsonContentType', () => {
  it.each([
    ['application/json', true],
    ['Application/JSON; charset=utf-8', true],
    ['text/plain', false],
    ['application/x-www-form-urlencoded', false],
    [undefined, false],
  ])('%j -> %s', (header, expected) => {
    expect(isJsonContentType(header)).toBe(expected);
  });
});
