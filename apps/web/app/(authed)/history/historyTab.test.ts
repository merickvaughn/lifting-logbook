import { historyTab, historyTabHref } from './historyTab';

// The History tab in the address (#2987).
describe('historyTab', () => {
  it('reads each tab the address can name', () => {
    expect(historyTab('timeline')).toBe('timeline');
    expect(historyTab('macrocycles')).toBe('macrocycles');
    expect(historyTab('measurements')).toBe('measurements');
  });

  it('opens Lift History for no parameter, an unknown one, or a repeated one', () => {
    expect(historyTab(undefined)).toBe('history');
    expect(historyTab(null)).toBe('history');
    expect(historyTab('nope')).toBe('history');
    expect(historyTab('Measurements')).toBe('history');
    expect(historyTab(['measurements', 'timeline'])).toBe('history');
  });
});

describe('historyTabHref', () => {
  it('names the tab, keeping the other parameters and the hash', () => {
    expect(historyTabHref('http://x.test/history?program=p1&finished=3#weight-heading', 'measurements')).toBe(
      '/history?program=p1&finished=3&tab=measurements#weight-heading',
    );
  });

  it('replaces a tab already named', () => {
    expect(historyTabHref('http://x.test/history?tab=measurements&program=p1', 'timeline')).toBe('/history?tab=timeline&program=p1');
  });

  it('leaves Lift History, the default, out of the address', () => {
    expect(historyTabHref('http://x.test/history?tab=measurements', 'history')).toBe('/history');
    expect(historyTabHref('http://x.test/history?program=p1&tab=timeline', 'history')).toBe('/history?program=p1');
  });
});
