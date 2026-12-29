import React from 'react';

const redirect = jest.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT ${url}`);
});
jest.mock('next/navigation', () => ({ redirect: (url: string) => redirect(url) }));
jest.mock('./FromApp', () => ({
  FromApp: function FromApp() {
    return null;
  },
}));

import Page, { metadata } from './page';
import { FromApp } from './FromApp';

const params = (to?: string) => ({ searchParams: Promise.resolve(to === undefined ? {} : { to }) });

describe('/sign-in/from-app page (#2997)', () => {
  const originalDevToken = process.env.DEV_AUTH_TOKEN;
  afterEach(() => {
    if (originalDevToken === undefined) delete process.env.DEV_AUTH_TOKEN;
    else process.env.DEV_AUTH_TOKEN = originalDevToken;
  });

  // The e2e title check can't read it: under the suite's dev auth the page redirects.
  it('has a title of its own', () => {
    expect(metadata.title).toBe('Signing in — Lifting Logbook');
  });

  it('hands the checked destination to the redeeming component', async () => {
    delete process.env.DEV_AUTH_TOKEN;
    const main = (await Page(params('/settings/physique'))) as React.ReactElement<{ children: React.ReactElement }>;
    expect(main.props.children.type).toBe(FromApp);
    expect(main.props.children.props).toEqual({ to: '/settings/physique' });
  });

  it('never hands on another site', async () => {
    delete process.env.DEV_AUTH_TOKEN;
    const main = (await Page(params('https://evil.example'))) as React.ReactElement<{ children: React.ReactElement }>;
    expect(main.props.children.props).toEqual({ to: '/' });
  });

  it('just goes on in dev-auth mode, which has no Clerk', async () => {
    process.env.DEV_AUTH_TOKEN = 'dev-user';
    await expect(Page(params('/settings/physique'))).rejects.toThrow('NEXT_REDIRECT /settings/physique');
  });
});
