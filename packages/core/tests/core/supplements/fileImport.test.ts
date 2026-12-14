import type { SupplementItem } from '@lifting-logbook/types';
import { SUPPLEMENT_TEXT_MAX } from '@lifting-logbook/types/values';
import { SUPPLEMENT_EXPORT_COLUMNS, supplementExportRows, toCsv, toTsv } from '../../../src/supplements/export';
import { defaultFileDecisions, fileImportBody, fileImportConflict, readSupplementFile } from '../../../src/supplements/fileImport';
import { parseCsvText } from '../../../src/utils/parser/parseCsvText';
import { catalogReference, findSupplement } from '../../../src/catalog/supplements';
import { LIFT, REST, dose, ing, item } from './supplementFixtures';

const dayTypes = [LIFT, REST];

const tricky: SupplementItem = item('t', {
  name: 'Mag; glycinate',
  manufacturer: '=Thorne',
  keyCompound: 'Magnesium',
  purpose: 'Sleep, recovery',
  timing: "'Night",
  shortNote: 'Line one\nline two, "quoted"',
  longNote: '',
  category: 'Mineral',
  typicalRange: '200-400 mg',
  ingredients: [ing('magnesium', 200, 'mg'), ing('l-theanine', 1.5, 'g')],
  links: [{ label: 'Shop: US', url: 'https://example.com/a;b' }, { label: '', url: 'https://example.com/c' }],
  doses: [
    dose({ slot: 'pre', amount: '1 (big) scoop × 2', servings: 2, dayTypes: ['lift', 'rest'] }),
    dose({ slot: 'pm', amount: '2\\3 g', servings: 0.5, dayTypes: [] }),
  ],
});

const plain: SupplementItem = item('p', { name: 'Glycine', status: 'pending', doses: [dose({ slot: 'all', amount: '3 g', dayTypes: [] })] });

const ALL = [...SUPPLEMENT_EXPORT_COLUMNS];

const readCsv = (items: SupplementItem[], against: SupplementItem[]) =>
  readSupplementFile(parseCsvText(toCsv(supplementExportRows({ items, dayTypes }, ALL)), { bom: true }), { items: against, dayTypes });

describe('readSupplementFile (#2216)', () => {
  it('reads every column of an exported CSV back as new rows with the same fields', () => {
    const read = readCsv([tricky, plain], []);
    if (!read.ok) throw new Error(read.error);
    expect(read.rows.map((r) => r.problems)).toEqual([[], []]);
    const body = fileImportBody(read.rows, defaultFileDecisions(read.rows), 'supplements.csv');
    expect(body.updates).toEqual([]);
    expect(body.rows).toEqual([
      {
        name: tricky.name,
        amount: '',
        timing: tricky.timing,
        purpose: tricky.purpose,
        shortNote: tricky.shortNote,
        longNote: '',
        links: tricky.links,
        doses: tricky.doses,
        status: 'active',
        manufacturer: tricky.manufacturer,
        keyCompound: tricky.keyCompound,
        category: tricky.category,
        typicalRange: tricky.typicalRange,
        ingredients: tricky.ingredients,
      },
      expect.objectContaining({ name: 'Glycine', status: 'pending', doses: plain.doses }),
    ]);
  });

  it('reads a copy for a spreadsheet the same as the CSV', () => {
    const tsv = toTsv(supplementExportRows({ items: [tricky], dayTypes }, ALL));
    const read = readSupplementFile(parseCsvText(tsv, { delimiter: '\t' }), { items: [], dayTypes });
    const csv = readCsv([tricky], []);
    expect(read).toEqual(csv);
  });

  it('starts a row matching an item’s name on Update, sending the file’s columns', () => {
    const before = { ...tricky, shortNote: 'old', doses: [], ingredients: [] };
    const read = readCsv([tricky, plain], [before, { ...plain, name: 'GLYCINE' }]);
    if (!read.ok) throw new Error(read.error);
    expect(read.rows.map((r) => r.match?.id)).toEqual(['t', 'p']);
    expect(defaultFileDecisions(read.rows)).toEqual(['update', 'update']);
    const body = fileImportBody(read.rows, ['update', 'skip'], 'S');
    expect(body.rows).toEqual([]);
    expect(body.skipped).toBe(1);
    const { itemId, ...fields } = body.updates?.[0] ?? { itemId: '' };
    expect(itemId).toBe('t');
    expect(fields).toEqual(expect.objectContaining({ shortNote: tricky.shortNote, doses: tricky.doses, links: tricky.links, ingredients: tricky.ingredients, status: 'active' }));
  });

  it('marks a row that would change nothing, and leaves it out of the updates', () => {
    const read = readCsv([tricky, plain], [tricky, plain]);
    if (!read.ok) throw new Error(read.error);
    expect(read.rows.map((r) => r.unchanged)).toEqual([true, true]);
    // Counted as skipped, so the API's log says what became of every row.
    expect(fileImportBody(read.rows, defaultFileDecisions(read.rows), 'S')).toEqual({ source: 'S', rows: [], updates: [], skipped: 2 });
    expect(() => fileImportBody(read.rows, ['update'], 'S')).toThrow('1 decisions for 2 rows');
  });

  it('leaves a mix’s Ingredients as they are: the export writes its parts’ (#2216 review)', () => {
    const part = { itemId: 'a', name: 'A', ingredients: [ing('magnesium', 200, 'mg')] };
    const mix = item('m', { name: 'Night mix', ingredients: [], parts: [part] });
    const same = readCsv([mix], [mix]);
    if (!same.ok) throw new Error(same.error);
    expect(same.rows[0]?.mix).toBe(true);
    expect(same.rows[0]?.problems).toEqual([]);
    expect(same.rows[0]?.unchanged).toBe(true);
    const edited = readSupplementFile([['Product', 'Ingredients', 'Short note'], ['Night mix', 'magnesium 300 mg', 'new']], { items: [mix], dayTypes });
    if (!edited.ok) throw new Error(edited.error);
    expect(edited.rows[0]?.problems).toEqual(['Night mix is a mix, so its ingredients come from its parts: updating it leaves Ingredients as they are.']);
    // An update leaves the mix's ingredients; "Add as new" makes a standalone item, which keeps the file's.
    expect(fileImportBody(edited.rows, ['update'], 'S').updates).toEqual([{ itemId: 'm', shortNote: 'new' }]);
    expect(fileImportBody(edited.rows, ['active'], 'S').rows[0]?.ingredients).toEqual([ing('magnesium', 300, 'mg')]);
  });

  it('flags a repeated product name and starts it on Skip', () => {
    const read = readSupplementFile([['Product', 'Short note'], ['Glycine', 'a'], ['glycine', 'b'], ['Zinc', ''], ['Zinc', '']], { items: [plain], dayTypes });
    if (!read.ok) throw new Error(read.error);
    expect(read.rows.map((r) => r.repeatOf)).toEqual([undefined, 2, undefined, 4]);
    expect(read.rows[1]?.problems).toEqual([]);
    // What updating Glycine from each line would change.
    expect(read.rows.map((r) => r.changes)).toEqual([['shortNote'], ['shortNote'], undefined, undefined]);
    expect(defaultFileDecisions(read.rows)).toEqual(['update', 'skip', 'active', 'skip']);
    expect(fileImportConflict(read.rows, defaultFileDecisions(read.rows))).toBeUndefined();
    // Two kept rows for one product would update one item twice, or add two of one name.
    expect(fileImportConflict(read.rows, ['update', 'update', 'active', 'skip'])).toBe(
      'Lines 2 and 3 name the same product. Set all but one of them to Skip.',
    );
    expect(fileImportConflict(read.rows, ['skip', 'skip', 'active', 'pending'])).toBe('Lines 4 and 5 name the same product. Set all but one of them to Skip.');
    // Every repeated product is named at once.
    expect(fileImportConflict(read.rows, ['update', 'update', 'active', 'active'])).toBe(
      'Lines 2 and 3 name the same product. Lines 4 and 5 name the same product. For each, set all but one to Skip.',
    );
    // A line left on Update that changes nothing isn't sent, so it doesn't clash.
    const same = readSupplementFile([['Product', 'Short note'], ['Glycine', plain.shortNote], ['Glycine', 'new']], { items: [plain], dayTypes });
    if (!same.ok) throw new Error(same.error);
    expect(same.rows[0]?.unchanged).toBe(true);
    expect(fileImportConflict(same.rows, ['update', 'update'])).toBeUndefined();
  });

  it('refuses what the import endpoint would: a link it can’t save, a long list, a long file', () => {
    const read = readSupplementFile(
      [
        ['Product', 'Links', 'Dosage', 'Ingredients'],
        ['Zinc', 'http://localhost/a; https://my_shop.example.com/b; https://10.0.0.1/c; https://example.co.uk/d', Array(101).fill('AM 1 g').join('; '), `${'x'.repeat(200)} 1 mg`],
      ],
      { items: [], dayTypes },
    );
    if (!read.ok) throw new Error(read.error);
    const [row] = read.rows;
    expect(row?.details.links?.map((l) => l.url)).toEqual(['https://10.0.0.1/c', 'https://example.co.uk/d']);
    // Links `@IsUrl` refuses (the reviews' lists), and a host in another script, refused on its
    // row rather than risked: written as punycode, it's kept.
    const refused = [
      `http://${'a'.repeat(64)}.com/`, 'http://300.1.1.1/', 'http://010.0.0.1/', 'http://a.com:0/', 'http://@a.com/', 'http://a:b:c@a.com/',
      'http://a@b@c.com/', 'http://ａｂ.com/', 'http://a.𝒜𝒜/', 'https://ünicode.com/x',
    ];
    const links = readSupplementFile([['Product', 'Links'], ['Zinc', [...refused, 'https://xn--nicode-2ya.com/x'].join('; ')]], { items: [], dayTypes });
    if (!links.ok) throw new Error(links.error);
    expect(links.rows[0]?.details.links?.map((l) => l.url)).toEqual(['https://xn--nicode-2ya.com/x']);
    expect(links.rows[0]?.problems).toHaveLength(refused.length);
    expect(row?.doses).toHaveLength(100);
    expect(row?.problems).toContain('Dosage has 101 entries, more than 100, so the rest were left out.');
    expect(row?.details.ingredients?.[0]?.key).toHaveLength(SUPPLEMENT_TEXT_MAX.name);
    const long = readSupplementFile([['Product'], ...Array.from({ length: 501 }, (_, i) => [`Item ${i}`])], { items: [], dayTypes });
    expect(long).toEqual({ ok: false, error: 'The file has 501 rows; an import takes at most 500. Split it into smaller files.' });
  });

  it('reads a blank servings count as a problem, using 1', () => {
    const read = readSupplementFile([['Product', 'Dosage'], ['Zinc', 'AM 3 g ×']], { items: [], dayTypes });
    expect(read.ok && read.rows[0]?.doses).toEqual([{ slot: 'am', amount: '3 g', servings: 1, dayTypes: [] }]);
    expect(read.ok && read.rows[0]?.problems).toEqual(['Dosage “AM 3 g ×” has servings that aren’t a number, so 1 was used.']);
  });

  it('matches headers in any case, ignores unknown columns and changes only the file’s columns', () => {
    const read = readSupplementFile(
      [
        ['PRODUCT', 'short NOTE', 'Rating'],
        ['Glycine', 'Before bed', '5'],
      ],
      { items: [plain], dayTypes },
    );
    if (!read.ok) throw new Error(read.error);
    expect(read.columns).toEqual(['product', 'shortNote']);
    expect(fileImportBody(read.rows, ['update'], 'S').updates).toEqual([{ itemId: 'p', shortNote: 'Before bed' }]);
  });

  it('reports an unknown slot, unit, day type, link and status, leaving each out', () => {
    const read = readSupplementFile(
      [
        ['Product', 'Dosage', 'Ingredients', 'Links', 'Status'],
        ['Zinc', 'With lunch 15 mg; Night 15 mg (Lift day, Leg day); Pre-workout 1 (Leg day)', 'Zinc 15 IU; Copper 1 mg', 'not a link', 'Maybe'],
      ],
      { items: [], dayTypes },
    );
    if (!read.ok) throw new Error(read.error);
    const [row] = read.rows;
    expect(row?.doses).toEqual([{ slot: 'pm', amount: '15 mg', servings: 1, dayTypes: ['lift'] }]);
    expect(row?.details.ingredients).toEqual([{ key: 'copper', amount: 1, unit: 'mg' }]);
    expect(row?.details.links).toEqual([]);
    expect(row?.status).toBeUndefined();
    expect(row?.problems).toEqual([
      expect.stringContaining('“With lunch 15 mg” doesn’t start with a timing slot'),
      'Day type “Leg day” isn’t one of your day types, so Night leaves it out.',
      'Day type “Leg day” isn’t one of your day types, so Pre-workout leaves it out.',
      'Pre-workout names no day type you have, and a workout dose needs one, so it was left out.',
      expect.stringContaining('has unit “IU”'),
      'Link “not a link” isn’t a web link this app can save, so it was left out.',
      'Status “Maybe” isn’t Active or Pending, so it was left as it is.',
    ]);
  });

  it('drops a Purpose or Typical range equal to the catalog’s, which the export wrote in their place', () => {
    const read = readSupplementFile(
      [
        ['Product', 'Purpose', 'Typical range'],
        ['Creatine monohydrate', 'x', ''],
      ],
      { items: [], dayTypes },
    );
    if (!read.ok) throw new Error(read.error);
    const catalogKey = read.rows[0]?.catalogKey;
    expect(catalogKey).toBe('creatine-monohydrate');
    // An item with the catalog's reference and no purpose or range of its own exports the catalog's.
    const entry = findSupplement('Creatine monohydrate');
    if (!entry) throw new Error('catalog has no creatine');
    const own = item('c', { name: 'Creatine monohydrate', catalogKey: entry.key, reference: catalogReference(entry) });
    const rows = supplementExportRows({ items: [own], dayTypes }, ['product', 'purpose', 'typicalRange']);
    expect(rows[1]?.[1]).not.toBe('');
    const written = (['purpose', 'typicalRange'] as const).filter((_, i) => rows[1]?.[i + 1] !== '');
    // Read as a new row, it's added with its catalog entry and without the catalog's text.
    const added = readSupplementFile(rows, { items: [], dayTypes });
    if (!added.ok) throw new Error(added.error);
    expect(added.rows[0]?.fromReference.add).toEqual(written);
    const [row] = fileImportBody(added.rows, ['active'], 'S').rows;
    expect(row).toEqual(expect.objectContaining({ catalogKey: entry.key }));
    expect(row).not.toHaveProperty('purpose');
    expect(row).not.toHaveProperty('typicalRange');
    // Read against the item, it changes nothing; added as new instead, it keeps the catalog link.
    const again = readSupplementFile(rows, { items: [own], dayTypes });
    if (!again.ok) throw new Error(again.error);
    expect(again.rows[0]?.fromReference.update).toEqual(written);
    expect(again.rows[0]?.unchanged).toBe(true);
    expect(fileImportBody(again.rows, ['active'], 'S').rows[0]).toEqual(expect.objectContaining({ catalogKey: entry.key }));
    // A Purpose the lifter set is kept, even when it equals the catalog's.
    const set = readSupplementFile(rows, { items: [{ ...own, purpose: rows[1]?.[1] ?? '' }], dayTypes });
    expect(set.ok && set.rows[0]?.fromReference.update).not.toContain('purpose');
    expect(set.ok && set.rows[0]?.details.purpose).toBe(rows[1]?.[1]);
    // A Purpose of only spaces exports the catalog's, so it reads back as the catalog's, not theirs.
    const blank = { ...own, purpose: '  ' };
    const spaces = readSupplementFile(supplementExportRows({ items: [blank], dayTypes }, ['product', 'purpose']), { items: [blank], dayTypes });
    expect(spaces.ok && spaces.rows[0]?.fromReference.update).toEqual(['purpose']);
  });

  it('refuses a file with no Product column, or no rows under it', () => {
    expect(readSupplementFile([['Name', 'Dose']], { items: [], dayTypes })).toEqual({ ok: false, error: expect.stringContaining('no Product column') });
    expect(readSupplementFile([['Product'], ['  ']], { items: [], dayTypes })).toEqual({ ok: false, error: expect.stringContaining('no rows') });
  });

  it('reads the timing words a lifter may type for a slot, in any case', () => {
    const read = readSupplementFile(
      [['Product', 'Dosage'], ['Zinc', 'Bedtime 15 mg; pre-workout 1 scoop (Lift day); anytime 2 g; AM; Evening 1 g ×2']],
      { items: [], dayTypes },
    );
    if (!read.ok) throw new Error(read.error);
    expect(read.rows[0]?.problems).toEqual([]);
    expect(read.rows[0]?.doses).toEqual([
      { slot: 'pm', amount: '15 mg', servings: 1, dayTypes: [] },
      { slot: 'pre', amount: '1 scoop', servings: 1, dayTypes: ['lift'] },
      { slot: 'all', amount: '2 g', servings: 1, dayTypes: [] },
      { slot: 'am', amount: '', servings: 1, dayTypes: [] },
      { slot: 'pm', amount: '1 g', servings: 2, dayTypes: [] },
    ]);
    // A word that only starts with one isn't read as it.
    const amber = readSupplementFile([['Product', 'Dosage'], ['Zinc', 'Ambient 1 g']], { items: [], dayTypes });
    expect(amber.ok && amber.rows[0]?.doses).toEqual([]);
  });

  it('gives a workout dose naming no day type every day type', () => {
    const read = readSupplementFile([['Product', 'Dosage'], ['Caffeine', 'Pre-workout 200 mg']], { items: [], dayTypes });
    if (!read.ok) throw new Error(read.error);
    expect(read.rows[0]?.doses).toEqual([{ slot: 'pre', amount: '200 mg', servings: 1, dayTypes: ['lift', 'rest'] }]);
  });
});
