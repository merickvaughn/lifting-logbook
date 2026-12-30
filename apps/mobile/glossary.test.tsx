import { GLOSSARY, type GlossaryTerm } from '@lifting-logbook/view-models';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { AccessibilityInfo, ScrollView } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import GlossaryScreen from './app/(authed)/glossary';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/more': MoreScreen,
  '(authed)/glossary': GlossaryScreen,
};

const TERMS: readonly GlossaryTerm[] = GLOSSARY.flatMap((s) => s.terms as readonly GlossaryTerm[]);

// spec: requirement-295
describe('the Glossary screen (#3201)', () => {
  it('opens from More in the app, not on the web', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/more' });
    fireEvent.press(await screen.findByRole('button', { name: 'Glossary, What the training words mean' }));
    expect(await screen.findByTestId('glossary-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/glossary');
  });

  it('shows every section and term the web page does', async () => {
    renderRouter(ROUTES, { initialUrl: '/glossary' });
    await screen.findByTestId('glossary-screen');
    for (const section of GLOSSARY) {
      expect(screen.getByRole('header', { name: section.title })).toBeTruthy();
      if ('intro' in section) expect(screen.getByText(section.intro)).toBeTruthy();
    }
    for (const t of TERMS) {
      const entry = within(screen.getByTestId(`glossary-term-${t.id}`));
      expect(entry.getByRole('header', { name: t.term })).toBeTruthy();
      expect(entry.getByText(t.definition)).toBeTruthy();
      if (t.aka) expect(entry.getByText(`Also: ${t.aka.join(', ')}`)).toBeTruthy();
      for (const kind of t.kinds ?? []) expect(entry.getByText(`• ${kind.name}: ${kind.meaning}`)).toBeTruthy();
      if (t.otherMeanings) {
        expect(entry.getByText('Elsewhere:')).toBeTruthy();
        for (const m of t.otherMeanings) expect(entry.getByText(`• ${m}`)).toBeTruthy();
      }
    }
  });

  it('opens at the term a link names, marked, with a screen reader moved to it', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    const target = TERMS[3];
    const section = GLOSSARY.find((s) => s.terms.some((t) => t.id === target.id));
    if (!section) throw new Error(`No section holds ${target.id}`);
    renderRouter(ROUTES, { initialUrl: `/glossary?term=${target.id}` });
    const entry = await screen.findByTestId(`glossary-term-${target.id}`);
    expect(entry.props.accessibilityState).toEqual({ selected: true });
    const scrollTo = jest.spyOn(within(screen.getByTestId('glossary-screen')).UNSAFE_getByType(ScrollView).instance, 'scrollTo').mockImplementation(() => {});
    // Its section's place, then its own within the section; the renderer runs no layout itself.
    fireEvent(screen.getByTestId(`glossary-section-${section.id}`), 'layout', { nativeEvent: { layout: { y: 400 } } });
    fireEvent(entry, 'layout', { nativeEvent: { layout: { y: 120 } } });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 520, animated: false });
    // On the term's heading, which TalkBack can focus; the card around it can't take focus.
    expect(focus).toHaveBeenCalledWith(expect.objectContaining({ props: expect.objectContaining({ accessibilityRole: 'header', children: target.term }) }), 'focus');
    // Once only: a later layout (a rotation) doesn't pull a screen reader back.
    fireEvent(entry, 'layout', { nativeEvent: { layout: { y: 130 } } });
    fireEvent(screen.getByTestId(`glossary-section-${section.id}`), 'layout', { nativeEvent: { layout: { y: 410 } } });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    // Only the named term is marked.
    expect(screen.getByTestId(`glossary-term-${TERMS[0].id}`).props.accessibilityState).toBeUndefined();
    focus.mockRestore();
  });

  it('marks nothing for an id that names no term', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    renderRouter(ROUTES, { initialUrl: '/glossary?term=no-such-term' });
    await screen.findByTestId('glossary-screen');
    for (const t of TERMS) expect(screen.getByTestId(`glossary-term-${t.id}`).props.accessibilityState).toBeUndefined();
    expect(focus).not.toHaveBeenCalled();
    focus.mockRestore();
  });
});
