import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dose, item } from '@/lib/__tests__/supplementsTestStack';
import type { Stack } from '@/lib/supplementsView';

jest.mock('@/lib/calendarDay', () => ({ localToday: () => '2026-12-13' }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

import { logClientError } from '@/lib/log-client-error';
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

beforeEach(() => window.localStorage.clear());

describe('ExportDialog (#2215)', () => {
  it('starts with the owner’s minimum set ticked and the rest unticked', () => {
    open();
    expect(screen.getByRole('heading', { name: 'Export your supplements' })).toBeInTheDocument();
    for (const name of ['Product', 'Manufacturer', 'Compound', 'Purpose', 'Dosage', 'Timing', 'Short note', 'Long note']) expect(box(name)).toBeChecked();
    for (const name of ['Status', 'Category', 'Typical range', 'Ingredients', 'Links']) expect(box(name)).not.toBeChecked();
  });

  it('copies the ticked columns tab-separated for a spreadsheet, one row per item, and says so', async () => {
    const user = userEvent.setup();
    open();
    for (const name of ['Compound', 'Timing', 'Short note', 'Long note']) await user.click(box(name));
    await user.click(screen.getByRole('button', { name: 'Copy for a spreadsheet' }));
    expect(await navigator.clipboard.readText()).toBe(
      'Product\tManufacturer\tPurpose\tDosage\nNutricost Pre-X\tNutricost\tEnergy\tPre-workout 1 scoop (Lift day)\nGlycine\t\t\tNight 3 g',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Copied 2 items for a spreadsheet.');
  });

  it('copies readable text: product (maker), then each filled column as a line', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Copy as text' }));
    expect(await navigator.clipboard.readText()).toBe(
      'Nutricost Pre-X (Nutricost)\n  Purpose: Energy\n  Dosage: Pre-workout 1 scoop (Lift day)\n\nGlycine\n  Dosage: Night 3 g\n  Short note: In tea, before bed',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Copied 2 items as text.');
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

  it('disables every export with no column ticked', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(['product']));
    open();
    await user.click(box('Product'));
    expect(screen.getByText('Tick at least one column.')).toBeInTheDocument();
    for (const name of ['Download CSV', 'Copy for a spreadsheet', 'Copy as text']) expect(screen.getByRole('button', { name })).toBeDisabled();
  });

  it('says so when the browser blocks the clipboard', async () => {
    const user = userEvent.setup();
    jest.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    open();
    await user.click(screen.getByRole('button', { name: 'Copy as text' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t copy: the browser blocked the clipboard.');
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(logClientError).toHaveBeenCalledWith('supplements.exportCopy', expect.any(DOMException), { format: 'as text', columns: 8 });
  });

  it('downloads a dated CSV that starts with a byte-order mark', async () => {
    const user = userEvent.setup();
    let blob: Blob | undefined;
    const createObjectURL = jest.fn((b: Blob) => {
      blob = b;
      return 'blob:export';
    });
    Object.assign(URL, { createObjectURL, revokeObjectURL: jest.fn() });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('supplements-2026-12-13.csv');
    });
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(['product', 'manufacturer']));
    open();
    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(click).toHaveBeenCalledTimes(1);
    // jsdom's Blob has no arrayBuffer(); FileReader reads the raw bytes, BOM included.
    const buffer = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(blob as Blob);
    });
    const bytes = Buffer.from(buffer);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.subarray(3).toString('utf8')).toBe('Product,Manufacturer\r\nNutricost Pre-X,Nutricost\r\nGlycine,\r\n');
    expect(screen.getByRole('status')).toHaveTextContent('Downloaded supplements-2026-12-13.csv.');
    click.mockRestore();
  });
});
