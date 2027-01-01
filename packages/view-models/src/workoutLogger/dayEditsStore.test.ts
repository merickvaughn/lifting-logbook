import { dayEditsKey, hasNoDayEdits, mergeDayEdits, parseDayEdits, withAddedSetRemoved } from './dayEditsStore';

// The key and stored form the web and the phone keep a workout's day edits in (#1579, #3437).
// spec: requirement-359

describe('dayEditsKey', () => {
  it('keys by the macrocycle id when known, else by program and macrocycle number', () => {
    expect(dayEditsKey('5-3-1', 2, 4, 'mc-9')).toBe('workout-draft:id:mc-9:4:day-edits');
    expect(dayEditsKey('5-3-1', 2, 4)).toBe('workout-draft:5-3-1:2:4:day-edits');
  });
});

describe('parseDayEdits', () => {
  const set = { setNum: 4, totalLoad: 300, reps: 5 };

  it('reads what was written', () => {
    const edits = { added: { Squat: [set] }, dropped: ['Squat#0:2'], answered: ['r1'], pairings: [{ label: 'A', members: [{ lift: 'Squat' }] }] };
    expect(parseDayEdits(JSON.stringify(edits))).toEqual(edits);
  });

  it('reads nothing kept, or anything it cannot read, as no edits', () => {
    const none = { added: {}, dropped: [] };
    expect(parseDayEdits(null)).toEqual(none);
    expect(parseDayEdits('not json')).toEqual(none);
    expect(parseDayEdits('[]')).toEqual(none);
    expect(parseDayEdits(JSON.stringify({ added: { Squat: [{ setNum: '4' }] }, dropped: [] }))).toEqual(none);
    expect(parseDayEdits(JSON.stringify({ added: {}, dropped: [4] }))).toEqual(none);
  });

  it('reads edits kept before answers and pairings as having none', () => {
    expect(parseDayEdits(JSON.stringify({ added: { Squat: [set] }, dropped: [], answered: 'x', pairings: [{}] }))).toEqual({
      added: { Squat: [set] },
      dropped: [],
    });
  });
});

const added = (setNum: number) => ({ setNum, totalLoad: 300, reps: 5 });

describe('mergeDayEdits', () => {
  it('puts the sets added meanwhile after the kept ones, once per set number, and joins the rest', () => {
    const stored = { added: { Squat: [added(4)] }, dropped: ['a'], answered: ['r1'] };
    const here = { added: { Squat: [added(4), added(5)], Bench: [added(6)] }, dropped: ['a', 'b'], answered: ['r2'] };
    expect(mergeDayEdits(stored, here)).toEqual({
      added: { Squat: [added(4), added(5)], Bench: [added(6)] },
      dropped: ['a', 'b'],
      answered: ['r1', 'r2'],
    });
  });

  it('keeps the stored pairings over those made meanwhile', () => {
    const p = (label: string) => [{ label, members: [{ lift: 'Squat' }] }];
    expect(mergeDayEdits({ added: {}, dropped: [], pairings: p('A') }, { added: {}, dropped: [], pairings: p('B') }).pairings).toEqual(p('A'));
    expect(mergeDayEdits({ added: {}, dropped: [] }, { added: {}, dropped: [], pairings: p('B') }).pairings).toEqual(p('B'));
  });
});

describe('withAddedSetRemoved', () => {
  it('takes the set off, and the lift with its last set', () => {
    const one = withAddedSetRemoved({ added: { Squat: [added(4), added(5)] }, dropped: [] }, 'Squat', 4);
    expect(one.added).toEqual({ Squat: [added(5)] });
    expect(withAddedSetRemoved(one, 'Squat', 5).added).toEqual({});
  });

  it('returns the edits themselves when there is no such set', () => {
    const edits = { added: { Squat: [added(4)] }, dropped: [] };
    expect(withAddedSetRemoved(edits, 'Squat', 9)).toBe(edits);
    expect(withAddedSetRemoved(edits, 'Bench', 4)).toBe(edits);
  });
});

describe('hasNoDayEdits', () => {
  it('is true only when nothing is added, dropped, answered or paired', () => {
    expect(hasNoDayEdits({ added: {}, dropped: [] })).toBe(true);
    expect(hasNoDayEdits({ added: { Squat: [] }, dropped: [], answered: [] })).toBe(true);
    expect(hasNoDayEdits({ added: { Squat: [added(4)] }, dropped: [] })).toBe(false);
    expect(hasNoDayEdits({ added: {}, dropped: ['a'] })).toBe(false);
    expect(hasNoDayEdits({ added: {}, dropped: [], answered: ['r'] })).toBe(false);
    expect(hasNoDayEdits({ added: {}, dropped: [], pairings: [{ label: 'A', members: [{ lift: 'Squat' }] }] })).toBe(false);
  });
});
