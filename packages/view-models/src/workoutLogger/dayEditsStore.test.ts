import { dayEditsKey, parseDayEdits } from './dayEditsStore';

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
