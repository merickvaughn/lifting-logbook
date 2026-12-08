import { fireEvent, render, screen } from '@testing-library/react';
import AppearanceForm from './AppearanceForm';

const theme = () => document.documentElement.getAttribute('data-theme');

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});
afterEach(() => jest.restoreAllMocks());

it('starts on Auto when nothing is stored', () => {
  render(<AppearanceForm />);
  expect(screen.getByRole('radio', { name: 'Auto' })).toBeChecked();
});

it('shows the stored mode, and applies and stores a new one', () => {
  window.localStorage.setItem('color-mode', 'light');
  window.localStorage.setItem('theme', 'iron');
  render(<AppearanceForm />);
  expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();

  fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));

  expect(theme()).toBe('iron-dark');
  expect(window.localStorage.getItem('color-mode')).toBe('dark');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('still changes the page, and says so, when the choice cannot be stored', () => {
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  render(<AppearanceForm />);

  fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));

  expect(theme()).toBe('navy-dark');
  expect(screen.getByRole('alert')).toHaveTextContent('lost when the page reloads');
});
