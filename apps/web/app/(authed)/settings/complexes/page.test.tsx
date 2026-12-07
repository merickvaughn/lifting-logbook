jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

import ComplexesPage from './page';

describe('ComplexesPage (#1742)', () => {
  it('redirects to Settings → Groups, which now lists complexes', () => {
    expect(() => ComplexesPage()).toThrow('REDIRECT:/settings/groups');
  });
});
