import { describe, expect, it } from 'vitest';
import { csvCell, type CsvCellKind, csvFile } from './csv';

const cell = (kind: CsvCellKind, value: string | null) => csvCell({ kind, value });

describe('csvCell: formula injection', () => {
  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '-2+3', '+81-3-1234-5678', '=HYPERLINK(1)'])(
    'text %j gets a leading apostrophe',
    (value) => {
      expect(cell('text', value)).toBe(`'${value}`);
    },
  );

  it('quotes after adding the apostrophe', () => {
    expect(cell('text', '\r=1')).toBe(`"'\r=1"`);
    expect(cell('text', '=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
  });

  it('phone fields keep + and - only when the whole value is a phone number', () => {
    expect(cell('phone', '+81-3-1234-5678')).toBe('+81-3-1234-5678');
    expect(cell('phone', '+81 (3) 1234 5678')).toBe('+81 (3) 1234 5678');
    expect(cell('phone', '+1+cmd|calc')).toBe("'+1+cmd|calc");
    expect(cell('phone', '=1+1')).toBe("'=1+1");
    expect(cell('phone', '@1')).toBe("'@1");
    expect(cell('phone', '-1 ext.2')).toBe("'-1 ext.2");
    expect(cell('phone', '\t03')).toBe("'\t03");
  });

  it('number fields keep the minus of a number, nothing else', () => {
    expect(cell('number', '-1234.5')).toBe('-1234.5');
    expect(cell('number', '12000000')).toBe('12000000');
    expect(cell('number', '-1+cmd')).toBe("'-1+cmd");
    expect(cell('number', '=1')).toBe("'=1");
  });

  it('leaves harmless texts alone, also with these characters inside', () => {
    for (const value of ['株式会社さくら', 'a=b', '03-1234-5678', 'x@example.co.jp', "'x"]) {
      expect(cell('text', value)).toBe(value);
    }
    expect(cell('text', null)).toBe('');
  });
});

describe('csvFile', () => {
  it('BOM, CRLF, quotes, line breaks and Japanese', () => {
    const file = csvFile(
      ['取引先名', '=見出し'],
      [
        [
          { kind: 'text', value: '㈱さくら, "本社"' },
          { kind: 'text', value: '1行目\n2行目' },
        ],
      ],
    );
    expect(file).toBe(`\uFEFF取引先名,'=見出し\r\n"㈱さくら, ""本社""","1行目\n2行目"\r\n`);
    expect([...Buffer.from(file, 'utf8').subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});
