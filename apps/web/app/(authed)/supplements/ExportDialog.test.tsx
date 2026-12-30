import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dose, item } from '@lifting-logbook/view-models/test-support/supplementsTestStack';
import type { Stack } from '@lifting-logbook/view-models/supplements';

jest.mock('@/lib/calendarDay', () => ({ localToday: () => '2026-12-13' }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('../settings/data/saveFile', () => ({ saveFile: jest.fn() }));

import { logClientError } from '@/lib/log-client-error';
import { saveFile } from '../settings/data/saveFile';
import ExportDialog, { EXPORT_COLUMNS_KEY } from './ExportDialog';

// Fixture stack: product names, makers and amounts only.
const stack: Stack = {
  dayTypes: [{ id: 'lift', name: 'Lift day' }],
  items: [
    item('pre-x', 'Nutricost Pre-X', { manufacturer: 'Nutricost', purpose: 'Energy', doses: [dose('pre', '1 scoop', ['lift'])] }),
    item('glycine', 'Glycine', { shortNote: 'In tea, before bed', doses: [dose('pm', '3 g')] }),
  ],
} as unknown as Stack;

const box = (name: string) => screen.getByRole('checkbox', { name });
const open = () => render(<ExportDialog stack={stack} onClose={jest.fn()} />);
const MINIMUM = ['Product', 'Manufacturer', 'Compound', 'Purpose', 'Dosage', 'Timing', 'Short note', 'Long note'];
const REST = ['Status', 'Category', 'Typical range', 'Ingredients', 'Links'];

beforeEach(() => {
  window.localStorage.clear();
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());

describe('ExportDialog (#2215)', () => {
  it('starts with the owner’s minimum set ticked, says the columns serve all three and are remembered', () => {
    open();
    expect(screen.getByRole('heading', { name: 'Export your supplements' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /Columns \(each button below uses these; remembered on this device\)/ })).toBeInTheDocument();
    for (const name of MINIMUM) expect(box(name)).toBeChecked();
    for (const name of REST) expect(box(name)).not.toBeChecked();
  });

  it('Tick all and Back to the usual 8 choose the columns in one click', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Tick all' }));
    for (const name of [...MINIMUM, ...REST]) expect(box(name)).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Back to the usual 8' }));
    for (const name of REST) expect(box(name)).not.toBeChecked();
  });

  it('copies the ticked columns tab-separated for a spreadsheet, one row per item, and says so', async () => {
    const user = userEvent.setup();
    open();
    for (const name of ['Compound', 'Timing', 'Short note', 'Long note']) await user.click(box(name));
    await user.click(screen.getByRole('button', { name: 'Copy for a spreadsheet' }));
    expect(await navigator.clipboard.readText()).toBe(
      'Product\tManufacturer\tPurpose\tDosage\nNutricost Pre-X\tNutricost\tEnergy\tPre-workout 1 scoop (Lift day)\nGlycine\t\t\tNight 3 g',
    );
    expect(screen.getByRole('status')).toContainElement(await screen.findByText('Copied 2 items for a spreadsheet.'));
  });

  it('copies readable text: product (maker), then each filled column as a line', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Copy as text' }));
    expect(await navigator.clipboard.readText()).toBe(
      'Nutricost Pre-X (Nutricost)\n  Purpose: Energy\n  Dosage: Pre-workout 1 scoop (Lift day)\n\nGlycine\n  Dosage: Night 3 g\n  Short note: In tea, before bed',
    );
    expect(await screen.findByText('Copied 2 items as text.')).toBeInTheDocument();
  });

  it('remembers the columns on this device', async () => {
    const user = userEvent.setup();
    const { unmount } = open();
    await user.click(box('Long note'));
    await user.click(box('Links'));
    unmount();
    open();
    expect(box('Long note')).not.toBeChecked();
    expect(box('Links')).toBeChecked();
    expect(JSON.parse(window.localStorage.getItem(EXPORT_COLUMNS_KEY) ?? '[]')).toContain('links');
  });

  it('starts from the minimum set when the stored choice is unreadable', () => {
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, '{not json');
    open();
    expect(box('Product')).toBeChecked();
    expect(box('Links')).not.toBeChecked();
  });

  it('starts from the minimum set when storage can’t be read, and still takes a choice when it can’t be written', async () => {
    const user = userEvent.setup();
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('disabled', 'SecurityError');
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    open();
    expect(box('Product')).toBeChecked();
    expect(box('Links')).not.toBeChecked();
    await user.click(box('Links'));
    expect(box('Links')).toBeChecked();
  });

  it('disables every export with no column ticked', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(['product']));
    open();
    await user.click(box('Product'));
    expect(screen.getByText('Tick at least one column.')).toBeInTheDocument();
    for (const name of ['Download CSV', 'Copy for a spreadsheet', 'Copy as text']) expect(screen.getByRole('button', { name })).toBeDisabled();
  });

  it('says so when the browser blocks the clipboard, again on a retry, and reports it', async () => {
    const user = userEvent.setup();
    jest.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    // jsdom has no scrollIntoView; the alert scrolls into view so a phone shows it (#2246 usability).
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    open();
    const alert = screen.getByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Copy as text' }));
    const first = await screen.findByText(/^Couldn’t copy: the browser blocked the clipboard\./);
    expect(alert).toContainElement(first);
    expect(scrolled).toEqual([alert]);
    // Text is for a message, so the CSV is no help; the spreadsheet copy offers it.
    expect(alert).toHaveTextContent('Try again, or allow clipboard access for this site.');
    await user.click(screen.getByRole('button', { name: 'Copy for a spreadsheet' }));
    expect(await screen.findByText(/download the CSV instead\.$/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(logClientError).toHaveBeenCalledWith('supplements.exportCopy', expect.any(DOMException), { format: 'as text', columns: 8 });
    // A retry puts a new text node in the alert, so a screen reader announces it again.
    await user.click(screen.getByRole('button', { name: 'Copy as text' }));
    const second = await screen.findByText(/^Couldn’t copy/);
    expect(alert).toContainElement(second);
    expect(second).not.toBe(first);
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it('previews the fullest item as Copy as text writes it, and a ticked column adds its line (#2246)', async () => {
    const user = userEvent.setup();
    open();
    const preview = screen.getByRole('region', { name: 'Preview: the item that fills the most of these columns, as Copy as text writes it' });
    expect(preview.textContent).toBe('Nutricost Pre-X (Nutricost)\n  Purpose: Energy\n  Dosage: Pre-workout 1 scoop (Lift day)');
    await user.click(box('Status'));
    expect(preview.textContent).toBe('Nutricost Pre-X (Nutricost)\n  Purpose: Energy\n  Dosage: Pre-workout 1 scoop (Lift day)\n  Status: Active');
    await user.click(box('Purpose'));
    expect(preview).not.toHaveTextContent('Purpose');
  });

  it('previews the item that fills the most ticked columns, so a column only a later item has still shows (#2246 usability)', async () => {
    const user = userEvent.setup();
    const plain = item('glycine', 'Glycine', { doses: [dose('pm', '3 g')] });
    const made = item('zinc', 'Zinc', { manufacturer: 'Thorne', doses: [dose('pm', '15 mg')] });
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(['product', 'dosage']));
    render(<ExportDialog stack={{ ...stack, items: [plain, made] } as unknown as Stack} onClose={jest.fn()} />);
    const preview = screen.getByRole('region', { name: 'Preview: the item that fills the most of these columns, as Copy as text writes it' });
    // A tie goes to the first in page order.
    expect(preview.textContent).toBe('Glycine\n  Dosage: Night 3 g');
    await user.click(box('Manufacturer'));
    expect(preview.textContent).toBe('Zinc (Thorne)\n  Dosage: Night 15 mg');
  });

  it('names the ticked columns no item fills, which the copy leaves out (#2246 usability)', async () => {
    const user = userEvent.setup();
    const plain = item('glycine', 'Glycine', { doses: [dose('pm', '3 g')] });
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(['product', 'manufacturer', 'dosage']));
    render(<ExportDialog stack={{ ...stack, items: [plain] } as unknown as Stack} onClose={jest.fn()} />);
    expect(
      screen.getByText('No item has Manufacturer filled in. Copy as text leaves it out; the CSV and the spreadsheet copy keep it as an empty column.'),
    ).toBeInTheDocument();
    await user.click(box('Short note'));
    expect(
      screen.getByText(
        'No item has Manufacturer and Short note filled in. Copy as text leaves them out; the CSV and the spreadsheet copy keep them as empty columns.',
      ),
    ).toBeInTheDocument();
    // A column some item fills isn't named.
    await user.click(box('Manufacturer'));
    await user.click(box('Short note'));
    expect(screen.queryByText(/^No item has/)).not.toBeInTheDocument();
  });

  it('shows no preview with no column ticked, and says there is nothing to preview for an empty list (#2246)', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ExportDialog stack={{ ...stack, items: [] }} onClose={jest.fn()} />);
    expect(screen.getByText('Nothing to preview: the list is empty.')).toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    unmount();
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(['product']));
    open();
    await user.click(box('Product'));
    expect(screen.queryByText(/^Preview:/)).not.toBeInTheDocument();
  });

  it('saves a dated CSV that starts with a byte-order mark', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(['product', 'manufacturer']));
    open();
    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    const [blob, name] = (saveFile as jest.Mock).mock.calls[0] as [Blob, string];
    expect(name).toBe('supplements-2026-12-13.csv');
    // jsdom's Blob has no arrayBuffer(); FileReader reads the raw bytes, byte-order mark included.
    const buffer = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(blob);
    });
    const bytes = Buffer.from(buffer);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.subarray(3).toString('utf8')).toBe('Product,Manufacturer\r\nNutricost Pre-X,Nutricost\r\nGlycine,\r\n');
    expect(screen.getByRole('status')).toContainElement(
      await screen.findByText('Saving supplements-2026-12-13.csv. Your browser shows it in its downloads.'),
    );
  });
});
