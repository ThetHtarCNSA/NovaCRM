import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanFileName, contentDisposition } from '../modules/records/attachment-file';
import { detectContentType } from './content-type';
import { LocalStorageService } from './local-storage.service';

describe('LocalStorageService', () => {
  let root: string;
  let storage: LocalStorageService;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'novacrm-storage-'));
    storage = new LocalStorageService(root);
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('saves, opens and deletes; a missing file is null and deleting it is no error', async () => {
    const key = `${randomUUID()}/${randomUUID()}`;
    await storage.save(key, Buffer.from('hello'));
    expect((await buffer((await storage.open(key))!)).toString()).toBe('hello');
    await expect(storage.save(key, Buffer.from('other'))).rejects.toThrow();
    expect((await buffer((await storage.open(key))!)).toString()).toBe('hello');
    await storage.delete(key);
    expect(await storage.open(key)).toBeNull();
    await expect(storage.delete(key)).resolves.toBeUndefined();
  });

  it.each(['../secret', `${randomUUID()}/../../x`, 'a/b', '', `${randomUUID()}\\${randomUUID()}`])(
    'refuses the key %j',
    async (key) => {
      await expect(storage.save(key, Buffer.from('x'))).rejects.toThrow('invalid storage key');
      await expect(storage.open(key)).rejects.toThrow('invalid storage key');
      await expect(storage.delete(key)).rejects.toThrow('invalid storage key');
      expect((await readdir(root)).length).toBeLessThanOrEqual(1);
    },
  );
});

describe('detectContentType()', () => {
  const zip = (...names: string[]) =>
    Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from(names.join('\0'))]);
  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);

  it.each<[string, Buffer, string, string]>([
    ['PDF', Buffer.from('%PDF-1.7\n'), 'a.pdf', 'application/pdf'],
    [
      'PNG named .pdf',
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa]),
      'a.pdf',
      'image/png',
    ],
    ['JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'a.jpg', 'image/jpeg'],
    ['HTML named .png', Buffer.from('<script>alert(1)</script>'), 'a.png', 'text/plain'],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'a.svg', 'text/plain'],
    ['UTF-8 CSV', Buffer.from('会社,金額\n'), 'a.csv', 'text/csv'],
    // 「会社」 in Shift_JIS (Japanese Excel).
    ['Shift_JIS CSV', Buffer.from([0x89, 0xef, 0x8e, 0xd0, 0x2c, 0x31]), 'a.csv', 'text/csv'],
    ['ZIP named .docx', zip('evil.exe'), 'a.docx', 'application/zip'],
    ['XLS', ole, 'a.xls', 'application/vnd.ms-excel'],
    ['XLSX with a password', ole, 'a.xlsx', 'application/x-ole-storage'],
    ['EXE named .txt', Buffer.from([0x4d, 0x5a, 0x90, 0, 3]), 'a.txt', 'application/octet-stream'],
  ])('%s', (_name, content, fileName, expected) => {
    expect(detectContentType(content, fileName)).toBe(expected);
  });

  it('recognises an Excel file inside its ZIP', () => {
    expect(detectContentType(zip('[Content_Types].xml', 'xl/workbook.xml'), 'a.XLSX')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });
});

describe('file names', () => {
  it('keeps only a safe last path part', () => {
    expect(cleanFileName('見積書 2026.pdf')).toBe('見積書 2026.pdf');
    expect(cleanFileName('C:\\temp\\a.txt')).toBe('a.txt');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('a\r\nb\u202E.txt')).toBe('ab.txt');
    expect(cleanFileName('..')).toBe('file');
    const long = cleanFileName(`${'あ'.repeat(300)}.xlsx`);
    expect(long).toHaveLength(255);
    expect(long.endsWith('.xlsx')).toBe(true);
  });

  it('builds a Content-Disposition that cannot be broken by the name', () => {
    expect(contentDisposition(`見積"1'.pdf`)).toBe(
      `attachment; filename="___1'.pdf"; filename*=UTF-8''%E8%A6%8B%E7%A9%8D%221%27.pdf`,
    );
    expect(() => contentDisposition(cleanFileName('\ud800.txt'))).not.toThrow();
  });
});
