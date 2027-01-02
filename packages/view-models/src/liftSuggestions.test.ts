import { LIFT_CATALOG, liftSpellings } from '@lifting-logbook/core';
import { liftBoxChoices, liftBoxMatches } from './liftSuggestions';

describe('liftBoxChoices and liftBoxMatches (#3304)', () => {
  const choices = liftBoxChoices([{ name: 'Sled Drag' }]);

  it('offers each lift once when several of its spellings match', () => {
    const matches = liftBoxMatches('Curl', choices, 100);
    expect(matches).toContain('Cable Curl');
    // One entry per catalog lift, however many of its aliases contain "curl".
    const ids = matches.map((name) => LIFT_CATALOG.find((lift) => lift.name === name)?.id ?? name);
    expect(new Set(ids).size).toBe(ids.length);
    for (const alias of liftSpellings('Cable Curl').filter((s) => s !== 'Cable Curl')) expect(matches).not.toContain(alias);
  });

  it('finds a lift by an alias and offers it by its catalog name', () => {
    expect(liftSpellings('Cable Curl')).toContain('CBL Curls');
    const matches = liftBoxMatches('CBL Cu', choices, 100);
    expect(matches).toContain('Cable Curl');
    expect(matches).not.toContain('CBL Curls');
  });

  it('offers none once the box holds a spelling exactly, and none when empty', () => {
    expect(liftBoxMatches('cable-curl', choices, 100)).toEqual([]);
    expect(liftBoxMatches('  ', choices, 100)).toEqual([]);
  });

  it('offers a custom lift by its name, and caps the list', () => {
    expect(liftBoxMatches('sled', choices, 100)).toEqual(['Sled Drag']);
    expect(liftBoxMatches('e', choices, 4)).toHaveLength(4);
  });

  it('names every lift once', () => {
    const names = choices.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('cable-curl');
  });
});
