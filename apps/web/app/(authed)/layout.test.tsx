import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SkipLink, SkipTarget } from '@/components/SkipLink';
import AuthedLayout from './layout';
import AppNav from './AppNav';
import SetOutboxSender from './SetOutboxSender';
import UnfinishedWorkoutReminder from './UnfinishedWorkoutReminder';
import WorkoutInProgressBar from './WorkoutInProgressBar';

jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(),
}));

jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';

const mockedAuth = auth as unknown as jest.Mock;
const mockedRedirect = redirect as unknown as jest.Mock;

const SENTINEL = 'protected-children-sentinel' as unknown as React.ReactNode;

/** The page content, still passed through verbatim, inside the skip link's target (#2573). */
function expectSkipTargetAround(node: React.ReactNode) {
  const wrapper = node as React.ReactElement<{ children: React.ReactNode }>;
  expect(wrapper.type).toBe(SkipTarget);
  expect(wrapper.props.children).toBe(SENTINEL);
}

describe('(authed) layout — defense-in-depth auth guard', () => {
  const originalDevToken = process.env.DEV_AUTH_TOKEN;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.DEV_AUTH_TOKEN;
    // Jest default NODE_ENV is 'test'; ensure each test starts from a known non-production value.
    (process.env as Record<string, string>).NODE_ENV = 'test';
  });

  afterAll(() => {
    if (originalDevToken === undefined) {
      delete process.env.DEV_AUTH_TOKEN;
    } else {
      process.env.DEV_AUTH_TOKEN = originalDevToken;
    }
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
  });

  it('redirects unauthenticated requests to /sign-in', async () => {
    mockedAuth.mockResolvedValue({ userId: null });

    await expect(
      AuthedLayout({ children: SENTINEL }),
    ).rejects.toThrow('REDIRECT:/sign-in');

    expect(mockedRedirect).toHaveBeenCalledWith('/sign-in');
  });

  it('renders children verbatim for authenticated requests', async () => {
    mockedAuth.mockResolvedValue({ userId: 'user_123' });

    const element = (await AuthedLayout({ children: SENTINEL })) as React.ReactElement;

    expect(mockedRedirect).not.toHaveBeenCalled();
    expect(element.type).toBe(React.Fragment);
    // The shell now renders the global app nav alongside the protected content,
    // which still passes through verbatim as the last child.
    const kids = (element.props as { children: React.ReactNode[] }).children;
    expect((kids[0] as React.ReactElement).type).toBe(AppNav);
    // The workout-in-progress bar sits right under the nav on every page (#1785).
    expect((kids[1] as React.ReactElement).type).toBe(WorkoutInProgressBar);
    // The reminder for an unfinished workout, in its own Suspense boundary (#3395).
    const reminder = kids[2] as React.ReactElement<{ children: React.ReactElement }>;
    expect(reminder.type).toBe(React.Suspense);
    expect(reminder.props.children.type).toBe(UnfinishedWorkoutReminder);
    // Sets waiting to send are sent, and counted, from every signed-in page (#2878).
    expect((kids[3] as React.ReactElement).type).toBe(SetOutboxSender);
    expectSkipTargetAround(kids[kids.length - 1]);
  });

  it('bypasses Clerk in non-production when DEV_AUTH_TOKEN is set', async () => {
    process.env.DEV_AUTH_TOKEN = 'dev-token';

    const element = (await AuthedLayout({ children: SENTINEL })) as React.ReactElement;

    expect(mockedAuth).not.toHaveBeenCalled();
    expect(mockedRedirect).not.toHaveBeenCalled();
    expect(element.type).toBe(React.Fragment);
    const kids = (element.props as { children: React.ReactNode[] }).children;
    expect((kids[0] as React.ReactElement).type).toBe(AppNav);
    expectSkipTargetAround(kids[kids.length - 1]);
  });

  it('puts the page content, after the nav, in the skip link’s href target (#2573)', async () => {
    mockedAuth.mockResolvedValue({ userId: 'user_123' });
    const element = (await AuthedLayout({ children: <p>Page content</p> })) as React.ReactElement;
    const kids = (element.props as { children: React.ReactNode[] }).children;
    render(
      <>
        <SkipLink />
        {kids[kids.length - 1]}
      </>,
    );

    const href = screen.getByRole('link', { name: 'Skip to main content' }).getAttribute('href') ?? '';
    const target = document.getElementById(href.replace(/^#/, ''));
    expect(target).not.toBeNull();
    expect(target).toContainElement(screen.getByText('Page content'));
  });

  it('leaves a click on page text where it was, so the next Tab follows the text (#2573)', async () => {
    mockedAuth.mockResolvedValue({ userId: 'user_123' });
    const element = (await AuthedLayout({ children: <p>Page content</p> })) as React.ReactElement;
    const kids = (element.props as { children: React.ReactNode[] }).children;
    render(<>{kids[kids.length - 1]}</>);

    await userEvent.setup().click(screen.getByText('Page content'));

    // A focusable target around the whole page would take focus here, and Tab would restart at its top.
    expect(document.body).toHaveFocus();
  });

  it('ignores DEV_AUTH_TOKEN in production and still calls auth()', async () => {
    process.env.DEV_AUTH_TOKEN = 'leaked-into-prod';
    (process.env as Record<string, string>).NODE_ENV = 'production';
    mockedAuth.mockResolvedValue({ userId: null });

    await expect(
      AuthedLayout({ children: SENTINEL }),
    ).rejects.toThrow('REDIRECT:/sign-in');

    expect(mockedAuth).toHaveBeenCalled();
    expect(mockedRedirect).toHaveBeenCalledWith('/sign-in');
  });
});
