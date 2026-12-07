jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  permanentRedirect: jest.fn((url: string) => {
    throw new Error(`PERMANENT_REDIRECT:${url}`);
  }),
}));

import ComplexesPage from './page';

describe('ComplexesPage (#1742)', () => {
  it('redirects for good to Settings → Groups, which now lists complexes', () => {
    expect(() => ComplexesPage()).toThrow('PERMANENT_REDIRECT:/settings/groups');
  });
});
