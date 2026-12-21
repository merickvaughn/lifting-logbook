import { blockStatus, defaultFocusPool, expandRollovers, prescribe } from '@src/core';
import { block, entry } from './focusFixtures';

describe('expandRollovers', () => {
  const rolling = block({ onEnd: 'autoroll', nextArea: 'Back' });
  const noPool = () => [];

  it('creates the successor of an active auto-roll block', () => {
    const poolFor = jest.fn(() => [entry('Lat Pulldown')]);
    const successors = expandRollovers([rolling], '2026-10-23', poolFor, 2.5);
    expect(poolFor).toHaveBeenCalledWith('Back');
    expect(successors).toEqual([
      {
        ...rolling,
        id: 'roll-sh',
        area: 'Back',
        start: '2027-01-01',
        onEnd: 'prompt',
        nextArea: null,
        pool: [entry('Lat Pulldown')],
      },
    ]);
    expect(successors.map((s) => blockStatus(s, '2026-10-23'))).toEqual(['queued']);
  });

  it('gives a macrocycle block a successor of one month from the day after its end, once it has ended (#2672)', () => {
    const macro = block({
      onEnd: 'autoroll',
      nextArea: 'Back',
      period: 'macrocycle',
      align: 'custom',
      start: '2026-10-05',
      macrocycleStart: '2026-10-05',
      end: '2026-12-25',
    });
    // Active: its end may still move with the macrocycle, so no successor is placed yet.
    expect(expandRollovers([macro], '2026-10-23', () => [entry('Lat Pulldown')], 2.5)).toEqual([]);
    expect(expandRollovers([macro], '2026-12-25', () => [entry('Lat Pulldown')], 2.5)).toEqual([]);
    const [successor] = expandRollovers([macro], '2026-12-26', () => [entry('Lat Pulldown')], 2.5);
    expect(successor).toMatchObject({ period: 'monthly', align: 'custom', start: '2026-12-26', area: 'Back' });
    expect(successor).not.toHaveProperty('end');
    expect(successor).not.toHaveProperty('macrocycleStart');
  });

  it('gives a successor that moves to or from a strength quality its own selection and progression (#2306)', () => {
    // Hammer Curl is in Grip's pool too.
    const pool = [entry('Hammer Curl', { trainingMax: 50 })];
    const toGrip = block({ onEnd: 'autoroll', nextArea: 'Grip', progression: 'percent_wave', pool });
    const [grip] = expandRollovers([toGrip], '2026-10-23', defaultFocusPool, 2.5);
    // Not raised as a percent_wave successor's would be: the block isn't on percent_wave now.
    expect(grip).toMatchObject({ area: 'Grip', selection: 'rotate', progression: 'manual', pool: defaultFocusPool('Grip') });

    const toBack = { ...toGrip, area: 'Grip', nextArea: 'Back', selection: 'rotate', progression: 'manual' } as const;
    const [back] = expandRollovers([toBack], '2026-10-23', defaultFocusPool, 2.5);
    expect(back).toMatchObject({ area: 'Back', selection: 'rules', progression: 'double', pool: defaultFocusPool('Back') });
  });

  it('still creates the successor once the block has ended', () => {
    expect(expandRollovers([rolling], '2027-02-01', noPool, 2.5)).toHaveLength(1);
  });

  it('is idempotent once the successor exists', () => {
    const successors = expandRollovers([rolling], '2026-10-23', noPool, 2.5);
    expect(expandRollovers([rolling, ...successors], '2026-10-23', noPool, 2.5)).toEqual([]);
  });

  it('skips blocks that prompt, have no next area, or have not started', () => {
    expect(expandRollovers([block({ onEnd: 'prompt', nextArea: 'Back' })], '2026-10-23', noPool, 2.5)).toEqual([]);
    expect(expandRollovers([block({ onEnd: 'autoroll', nextArea: null })], '2026-10-23', noPool, 2.5)).toEqual([]);
    expect(expandRollovers([rolling], '2026-09-15', noPool, 2.5)).toEqual([]);
  });

  it('treats a same-series block running into the successor start as covering it', () => {
    const overlapping = block({ id: 'x', align: 'custom', period: 'monthly', start: '2026-12-20' });
    expect(expandRollovers([rolling, overlapping], '2026-10-23', noPool, 2.5)).toEqual([]);
  });

  describe('under percent_wave progression (#1213)', () => {
    // The proposal's example: Cable Curl, max 60 at 80% for 10, increment 2.5. The block
    // plans 47.5; its successor starts from a max of 62.5, so it plans 50.
    const curl = entry('Cable Curl', { trainingMax: 60, percent: 80, repsHigh: 10 });
    const biceps = block({
      id: 'bi',
      area: 'Biceps',
      progression: 'percent_wave',
      onEnd: 'autoroll',
      // Another area, whose pool `poolFor` picks; the same one copies the block's (#2580).
      nextArea: 'Forearms',
      pool: [curl, entry('Hammer Curl', { trainingMax: 50 })],
    });
    const freshPool = () => [entry('Cable Curl'), entry('Spider Curl')];

    it('raises the max of every lift the successor shares with the block, by the increment', () => {
      const [successor] = expandRollovers([biceps], '2026-10-23', freshPool, 2.5);
      const carried = { ...curl, trainingMax: 62.5 };
      expect(successor?.pool).toEqual([carried, entry('Spider Curl')]);
      expect(prescribe(biceps, curl, 3, 2.5, '2026-10-20')).toMatchObject({ weight: 47.5 });
      expect(prescribe(biceps, carried, 3, 2.5, '2026-10-20')).toMatchObject({ weight: 50 });
    });

    it("carries a style lift's max unchanged, as it rises by the style's own rule (#2540)", () => {
      const styled = { ...curl, style: 'reverse_pyramid' as const };
      const [successor] = expandRollovers([{ ...biceps, pool: [styled] }], '2026-10-23', freshPool, 2.5);
      expect(successor?.pool).toEqual([styled, entry('Spider Curl')]);
    });

    it('leaves the successor pool alone under any other progression', () => {
      const [successor] = expandRollovers([{ ...biceps, progression: 'manual' }], '2026-10-23', freshPool, 2.5);
      expect(successor?.pool).toEqual(freshPool());
    });
  });

  // #2580: the same target again keeps the block's lifts, styles and 5/3/1 wave.
  describe('rolling into the same target', () => {
    const waved = entry('Hammer Curl', { trainingMax: 50, style: 'wave_531', waveStart: '2026-10-05' });
    const added = entry('Spider Curl', { sets: 4 });
    const same = block({ id: 'bi', area: 'Biceps', onEnd: 'autoroll', nextArea: 'Biceps', pool: [waved, added] });
    const poolFor = jest.fn(() => [entry('Cable Curl')]);

    it("copies the block's pool, not the area's default one", () => {
      const [successor] = expandRollovers([same], '2026-10-23', poolFor, 2.5);
      expect(successor?.pool).toEqual([waved, added]);
      expect(poolFor).not.toHaveBeenCalled();
    });

    it('raises a copied percent_wave max by the increment, and leaves a style lift its own', () => {
      const curl = entry('Cable Curl', { trainingMax: 60 });
      const [successor] = expandRollovers([{ ...same, progression: 'percent_wave', pool: [curl, waved] }], '2026-10-23', poolFor, 2.5);
      expect(successor?.pool).toEqual([{ ...curl, trainingMax: 62.5 }, waved]);
    });
  });

  it('ignores other series and earlier blocks in the same series', () => {
    const otherSeries = block({ id: 'x', series: 's9', start: '2027-01-01' });
    const earlier = block({ id: 'old', start: '2026-07-01' });
    expect(expandRollovers([rolling, otherSeries, earlier], '2026-10-23', noPool, 2.5)).toHaveLength(1);
  });
});
