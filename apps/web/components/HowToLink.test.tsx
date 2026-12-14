import { render, screen } from '@testing-library/react';
import { builtInLiftFor } from '@lifting-logbook/core';
import HowToLink from './HowToLink';

describe('HowToLink', () => {
  it("links a catalog lift's curated video in a new tab, named for the lift", () => {
    render(<HowToLink liftName="Back Squat" />);
    const link = screen.getByRole('link', { name: /^How to: Back Squat, video, .* opens in a new tab$/ });
    expect(link).toHaveAttribute('href', builtInLiftFor('Back Squat')?.demo?.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveTextContent('How to');
  });

  it('falls back to a YouTube search for a lift with no curated video', () => {
    render(<HowToLink liftName="My Odd Lift" />);
    const link = screen.getByRole('link', {
      name: 'How to: My Odd Lift, search YouTube for form videos, opens in a new tab',
    });
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/results?search_query=My%20Odd%20Lift+form');
  });

  it("puts the lifter's own link first, with its host in the visible label", () => {
    render(<HowToLink liftName="Back Squat" lifterUrl="https://www.instagram.com/p/abc/" />);
    const link = screen.getByRole('link', {
      name: 'How to (instagram.com): Back Squat, your video link, opens in a new tab',
    });
    expect(link).toHaveAttribute('href', 'https://www.instagram.com/p/abc/');
    expect(link).toHaveTextContent('How to (instagram.com)');
  });
});
