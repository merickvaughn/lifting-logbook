import { render, screen } from '@testing-library/react';
import { AppVersion } from './AppVersion';

const REPO_URL = 'https://github.com/merickvaughn/lifting-logbook';
const SHA = '09ec18164cd6216a4c810834abe95a635bed8dda';
const KEYS = ['GIT_SHA', 'COMMIT_DATE', 'DEPLOYMENT_ENVIRONMENT'] as const;

describe('AppVersion', () => {
  const original = { ...process.env };

  beforeEach(() => {
    for (const key of KEYS) delete process.env[key];
  });

  afterAll(() => {
    process.env = original;
  });

  function setBuild(environment: string) {
    process.env.GIT_SHA = SHA;
    process.env.COMMIT_DATE = '2026-12-08';
    process.env.DEPLOYMENT_ENVIRONMENT = environment;
  }

  const text = (container: HTMLElement) => container.querySelector('p')?.textContent;
  const hrefOf = (name: string) => screen.getByRole('link', { name }).getAttribute('href');

  it('shows the commit date and short commit, with both look-ahead links', () => {
    setBuild('production');
    const { container } = render(<AppVersion />);

    expect(screen.getByRole('region', { name: 'About' })).toBeInTheDocument();
    expect(text(container)).toBe('Version 2026-12-08 · 09ec181');
    expect(hrefOf('09ec181')).toBe(`${REPO_URL}/commit/${SHA}`);
    expect(hrefOf('Merged but not yet deployed')).toBe(`${REPO_URL}/compare/${SHA}...main`);
    expect(hrefOf('Roadmap')).toBe(`${REPO_URL}/blob/main/ROADMAP.md`);
  });

  it('names the environment outside production', () => {
    setBuild('staging');
    const { container } = render(<AppVersion />);

    expect(text(container)).toBe('Version 2026-12-08 · 09ec181 · staging');
  });

  it('shows the commit alone when the build carries no date', () => {
    setBuild('production');
    process.env.COMMIT_DATE = '';
    const { container } = render(<AppVersion />);

    expect(text(container)).toBe('Version 09ec181');
  });

  it.each([undefined, '', 'unknown'])(
    'reads "Local build" with only the roadmap link when GIT_SHA is %p',
    (sha) => {
      if (sha !== undefined) process.env.GIT_SHA = sha;
      const { container } = render(<AppVersion />);

      expect(text(container)).toBe('Local build');
      expect(screen.getAllByRole('link')).toHaveLength(1);
      expect(hrefOf('Roadmap')).toBe(`${REPO_URL}/blob/main/ROADMAP.md`);
    },
  );
});
