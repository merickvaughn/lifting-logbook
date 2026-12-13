import { parse } from 'csv-parse/sync';
import type { SupplementItem } from '@lifting-logbook/types';
import {
  DEFAULT_EXPORT_COLUMNS,
  SUPPLEMENT_EXPORT_COLUMNS,
  doseText,
  guardCell,
  supplementExportRows,
  toCsv,
  toReadableText,
  toTsv,
  unguardCell,
} from '../../../src/supplements/export';
import { LIFT, REST, dose, ing, item } from './supplementFixtures';

const dayTypes = [LIFT, REST];

const creatine: SupplementItem = item('c', {
  name: 'Creatine monohydrate',
  manufacturer: 'Thorne',
  keyCompound: 'Creatine',
  purpose: 'Strength',
  timing: 'Any time',
  shortNote: 'In shake',
  longNote: 'Rebuy, 90 servings',
  category: 'Performance',
  typicalRange: '3-5 g',
  ingredients: [ing('creatine', 5, 'g')],
  links: [{ label: 'Amazon', url: 'https://www.amazon.com/dp/B000' }, { label: '', url: 'https://example.com/c' }],
  doses: [dose({ slot: 'pre', amount: '3 g', servings: 2, dayTypes: ['lift'] }), dose({ slot: 'pm', amount: '2 g', servings: 1, dayTypes: [] })],
});

describe('supplementExportRows (#2215)', () => {
  it('writes a header and one row per item, in the export order whatever order the columns are given', () => {
    const rows = supplementExportRows({ items: [creatine], dayTypes }, ['purpose', 'product']);
    expect(rows).toEqual([
      ['Product', 'Purpose'],
      ['Creatine monohydrate', 'Strength'],
    ]);
  });

  it('writes every column', () => {
    const [header, row] = supplementExportRows({ items: [creatine], dayTypes }, SUPPLEMENT_EXPORT_COLUMNS);
    expect(Object.fromEntries((header ?? []).map((h, i) => [h, row?.[i]]))).toEqual({
      Product: 'Creatine monohydrate',
      Manufacturer: 'Thorne',
      Compound: 'Creatine',
      Purpose: 'Strength',
      Dosage: 'Pre-workout 3 g ×2 (Lift day); Night 2 g',
      Timing: 'Any time',
      'Short note': 'In shake',
      'Long note': 'Rebuy, 90 servings',
      Status: 'Active',
      Category: 'Performance',
      'Typical range': '3-5 g',
      Ingredients: 'Creatine 5 g',
      Links: 'Amazon: https://www.amazon.com/dp/B000; https://example.com/c',
    });
  });

  it('starts with the owner’s minimum set', () => {
    expect(supplementExportRows({ items: [], dayTypes }, DEFAULT_EXPORT_COLUMNS)[0]).toEqual([
      'Product', 'Manufacturer', 'Compound', 'Purpose', 'Dosage', 'Timing', 'Short note', 'Long note',
    ]);
  });

  it('falls back to the catalog’s uses and typical range when the lifter set none', () => {
    const fromCatalog = item('k', {
      reference: { uses: ['Strength', 'Power'], evidence: { level: 'strong', reason: '' }, cautions: [], typicalRange: '3-5 g/day', sources: [] },
    });
    const [, row] = supplementExportRows({ items: [fromCatalog], dayTypes }, ['purpose', 'typicalRange']);
    expect(row).toEqual(['Strength; Power', '3-5 g/day']);
  });

  it('writes a mix’s ingredients from its parts, an item with no dose as a blank Dosage, and Pending', () => {
    const mix = item('m', {
      status: 'pending',
      doses: [],
      parts: [
        { itemId: 'a', name: 'A', ingredients: [ing('caffeine', 200)] },
        { itemId: 'b', name: 'B', ingredients: [ing('l-theanine', 100)] },
      ],
    });
    const [, row] = supplementExportRows({ items: [mix], dayTypes }, ['dosage', 'status', 'ingredients']);
    expect(row).toEqual(['', 'Pending', 'Caffeine 200 mg; L-theanine 100 mg']);
  });
});

describe('doseText', () => {
  it('leaves out a blank amount, servings of 1 and no day types, and names every day type', () => {
    expect(doseText(dose({ slot: 'am', amount: '', servings: 1, dayTypes: [] }), dayTypes)).toBe('Morning');
    expect(doseText(dose({ slot: 'pre', amount: '1 scoop', servings: 1.5, dayTypes: ['lift', 'rest'] }), dayTypes)).toBe(
      'Pre-workout 1 scoop ×1.5 (Lift day, Rest day)',
    );
  });
  it('writes a day type the stack no longer has by its id, so the dose stays limited to it', () => {
    expect(doseText(dose({ slot: 'post', amount: '1', dayTypes: ['gone'] }), dayTypes)).toBe('Post-workout 1 (gone)');
  });
  it('escapes what would end an amount or a day type name, and leaves the common case plain', () => {
    const odd = [{ id: 'h', name: 'Lift, heavy (A)' }];
    expect(doseText(dose({ slot: 'pre', amount: '1 scoop (10 g); ×2 \\ cap', servings: 2, dayTypes: ['h'] }), odd)).toBe(
      'Pre-workout 1 scoop \\(10 g\\)\\; \\×2 \\\\ cap ×2 (Lift\\, heavy \\(A\\))',
    );
  });
  it('writes servings exactly, however many decimals', () => {
    expect(doseText(dose({ slot: 'am', amount: '', servings: 1 / 3, dayTypes: [] }), dayTypes)).toBe('Morning ×0.3333333333333333');
  });
});

describe('Links cell', () => {
  it('escapes a colon in a label and a semicolon anywhere, so each link splits back on its first unescaped ": "', () => {
    const linked = item('l', { links: [{ label: 'Shop: EU', url: 'https://x.test/a;b' }] });
    expect(supplementExportRows({ items: [linked], dayTypes }, ['links'])[1]).toEqual(['Shop\\: EU: https://x.test/a\\;b']);
  });
});

describe('toCsv and toTsv', () => {
  const rows = [
    ['Product', 'Long note'],
    ['Fish oil, triple', 'Says "burp-free"\nTake with food'],
  ];
  it('quotes a cell with a comma, quote or line break, doubling quotes, with CRLF line ends (RFC 4180)', () => {
    expect(toCsv(rows)).toBe('Product,Long note\r\n"Fish oil, triple","Says ""burp-free""\nTake with food"\r\n');
  });
  it('separates by tab and quotes only what needs it there', () => {
    expect(toTsv(rows)).toBe('Product\tLong note\nFish oil, triple\t"Says ""burp-free""\nTake with food"');
  });
  it('guards a cell a spreadsheet would run as a formula, and the guard comes off again', () => {
    for (const cell of ['=HYPERLINK("x")', '+1', '-2 g', '@SUM(A1)', '  =1', '\tx', '\rx', '\u{FF1D}1']) {
      expect(guardCell(cell)).toBe(`'${cell}`);
      expect(unguardCell(guardCell(cell))).toBe(cell);
    }
    expect(guardCell('Creatine')).toBe('Creatine');
    expect(toCsv([['=1+1']])).toBe("'=1+1\r\n");
    expect(toTsv([['=1+1', '-2']])).toBe("'=1+1\t'-2");
  });
  it('guards a cell that already starts with an apostrophe, so every value reads back as written', () => {
    for (const cell of ["'tis the season", "'=x", "''", "'-2", "'"]) {
      expect(unguardCell(guardCell(cell))).toBe(cell);
    }
    expect(guardCell("'=x")).toBe("''=x");
  });
  it('writes CSV an RFC 4180 parser reads back cell for cell, guards and line breaks included', () => {
    const rows = [
      ['Product', 'Long note', 'Links'],
      ['Fish oil, triple', 'Line one\r\nline two\rthree', "'=x; =y"],
      ['-2 g', '"quoted"', ''],
    ];
    const read = (parse(toCsv(rows)) as string[][]).map((r) => r.map(unguardCell));
    expect(read).toEqual(rows);
  });
});

describe('toReadableText', () => {
  it('writes a block per item: product (maker), then each non-blank cell as a labelled line', () => {
    const stack = { items: [creatine, item('g', { name: 'Glycine', doses: [] })], dayTypes };
    expect(toReadableText(stack, ['shortNote', 'product', 'manufacturer', 'purpose', 'dosage'])).toBe(
      [
        'Creatine monohydrate (Thorne)',
        '  Purpose: Strength',
        '  Dosage: Pre-workout 3 g ×2 (Lift day); Night 2 g',
        '  Short note: In shake',
        '',
        'Glycine',
      ].join('\n'),
    );
  });
  it('guards a product name a spreadsheet would run, since a paste puts the line in a cell', () => {
    expect(toReadableText({ items: [item('x', { name: '=HYPERLINK("x")' })], dayTypes }, ['product'])).toBe(`'=HYPERLINK("x")`);
  });
});
