import { addedLoadNote, loggedTotalLoad } from './bodyweightLoad';

describe('loggedTotalLoad (#2975)', () => {
  it('adds the body weight the logger subtracted', () => {
    expect(loggedTotalLoad({ weight: 25, loggedBodyWeight: 180 })).toBe(205);
  });

  it('drops float noise from a kg weigh-in', () => {
    expect(loggedTotalLoad({ weight: 25.1, loggedBodyWeight: 178.6 })).toBe(203.7);
  });

  it('reads a set with no logged body weight as its whole load', () => {
    expect(loggedTotalLoad({ weight: 210 })).toBe(210);
  });
});

describe('addedLoadNote (#2975)', () => {
  it('names the added load', () => {
    expect(addedLoadNote(25, 'lbs')).toBe('+25 lbs added');
  });

  it('says body weight only when nothing is added', () => {
    expect(addedLoadNote(0, 'lbs')).toBe('body weight only');
  });
});
