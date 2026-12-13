import { render, screen } from '@testing-library/react';
import NotFound, { metadata } from './not-found';

// #2228: a themed 404 inside a main landmark, with a way back.
describe('NotFound', () => {
  it('has a main landmark, one heading and a link home', () => {
    render(<NotFound />);
    const main = screen.getByRole('main');
    expect(main).toContainElement(screen.getByRole('heading', { level: 1, name: 'Page not found' }));
    expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/');
  });

  it('titles the page so the tab says it was not found', () => {
    expect(metadata.title).toBe('Page not found — Lifting Logbook');
  });
});
