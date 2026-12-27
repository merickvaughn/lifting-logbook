import { appDestination, ticketFromHash } from './destination';

describe('appDestination (#2997)', () => {
  it.each([
    ['/history?tab=measurements#measurements-heading', '/history?tab=measurements#measurements-heading'],
    ['/settings/physique', '/settings/physique'],
    ['/programs/focus?area=Upper%20chest', '/programs/focus?area=Upper%20chest'],
  ])('keeps a path on this site: %s', (to, expected) => {
    expect(appDestination(to)).toBe(expected);
  });

  it.each([
    ['another site', 'https://evil.example/x'],
    ['a protocol-relative address', '//evil.example/x'],
    ['a backslash address browsers read as another host', '/\\evil.example/x'],
    ['a dot segment that leaves two slashes', '/.//evil.example'],
    ['a parent segment that leaves two slashes', '/..//evil.example'],
    ['a step down and back up that leaves two slashes', '/a/..//evil.example'],
    ['a dot segment before a backslash', '/./\\evil.example'],
    ['a relative path', 'history'],
    ['a script', 'javascript:alert(1)'],
    ['nothing', undefined],
    ['a repeated parameter', ['/a', '/b']],
  ])('sends %s home', (_name, to) => {
    expect(appDestination(to)).toBe('/');
  });
});

describe('ticketFromHash (#2997)', () => {
  it('reads the ticket from the fragment', () => {
    expect(ticketFromHash('#ticket=abc.def')).toBe('abc.def');
  });

  it('is null without one', () => {
    expect(ticketFromHash('')).toBeNull();
    expect(ticketFromHash('#ticket=')).toBeNull();
    expect(ticketFromHash('#other=1')).toBeNull();
  });
});
