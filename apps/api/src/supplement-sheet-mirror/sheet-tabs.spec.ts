import { emptyStackState } from '@lifting-logbook/core';
import { SupplementItem } from '@lifting-logbook/types';
import { supplementsRows } from './sheet-tabs';

const item = (over: Partial<SupplementItem>): SupplementItem => ({
  id: 'z',
  name: 'Zinc',
  manufacturer: '',
  keyCompound: '',
  purpose: '',
  timing: '',
  shortNote: '',
  longNote: '',
  status: 'active',
  unverified: false,
  links: [],
  category: '',
  typicalRange: '',
  ingredients: [],
  doses: [],
  ...over,
});

const notesOf = (over: Partial<SupplementItem>) => {
  const rows = supplementsRows({ ...emptyStackState(), items: [item(over)] });
  return rows[1]?.[6];
};

describe('supplementsRows Notes (#2214)', () => {
  it('puts the purpose first in Notes, labelled, so a mirrored sheet keeps it', () => {
    expect(notesOf({ purpose: 'Immunity', shortNote: 'With food', longNote: 'Rebuy Thorne' })).toBe('Purpose: Immunity\n\nWith food\n\nRebuy Thorne');
  });
  it('leaves the label out when there is no purpose', () => {
    expect(notesOf({ shortNote: 'With food' })).toBe('With food');
  });
});
