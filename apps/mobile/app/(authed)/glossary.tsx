import { GLOSSARY, type GlossaryTerm } from '@lifting-logbook/view-models';
import { useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo, useRef } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Card } from '../../components/Card';
import { Screen } from '../../components/Screen';
import { useTheme, type Theme } from '../../theme';

/**
 * The glossary on the phone (#3201), from the same `GLOSSARY` as the web's `/glossary` page: each
 * section's heading and intro, then each term with its other names, its meaning, the kinds it
 * covers and what the word means elsewhere. A link that names a term (`/glossary?term=<id>`, the id
 * the web uses as the term's anchor) scrolls to it, marks it, and moves a screen reader to it, as
 * the web does for `/glossary#<id>` (#2414).
 */
export default function GlossaryScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { term: target } = useLocalSearchParams<{ term?: string }>();
  const scrollRef = useRef<ScrollView>(null);
  // The named term's heading: TalkBack can focus it, where the card around it isn't focusable.
  const targetRef = useRef<Text>(null);
  // Where each section sits in the list, so the named term's place in its section can be scrolled to.
  const sectionY = useRef<Record<string, number>>({});
  const targetY = useRef<{ section: string; y: number } | null>(null);

  // Once, like the focus below: a later layout (a rotation) leaves the reader where they scrolled to.
  const scrolled = useRef(false);
  const scrollToTarget = () => {
    const at = targetY.current;
    const top = at ? sectionY.current[at.section] : undefined;
    if (scrolled.current || !at || top === undefined) return;
    scrolled.current = true;
    scrollRef.current?.scrollTo({ y: top + at.y, animated: false });
  };

  // A screen reader's focus moves to the term once, when it is first laid out, so it is on screen.
  const focused = useRef(false);
  const focusTarget = () => {
    if (focused.current || !targetRef.current) return;
    focused.current = true;
    AccessibilityInfo.sendAccessibilityEvent(targetRef.current, 'focus');
  };

  return (
    <Screen testID="glossary-screen" align="start" scrollRef={scrollRef}>
      {GLOSSARY.map((section) => (
        <View
          key={section.id}
          testID={`glossary-section-${section.id}`}
          style={styles.section}
          onLayout={(e) => {
            sectionY.current[section.id] = e.nativeEvent.layout.y;
            scrollToTarget();
          }}
        >
          <Text accessibilityRole="header" style={styles.sectionHeading}>
            {section.title}
          </Text>
          {'intro' in section ? <Text style={styles.text}>{section.intro}</Text> : null}
          {section.terms.map((t: GlossaryTerm) => {
            const targeted = t.id === target;
            return (
              <View
                key={t.id}
                testID={`glossary-term-${t.id}`}
                accessibilityState={targeted ? { selected: true } : undefined}
                onLayout={
                  targeted
                    ? (e) => {
                        targetY.current = { section: section.id, y: e.nativeEvent.layout.y };
                        scrollToTarget();
                        focusTarget();
                      }
                    : undefined
                }
              >
                <Card style={targeted ? styles.targeted : undefined}>
                  <Text ref={targeted ? targetRef : undefined} accessibilityRole="header" style={styles.term}>
                    {t.term}
                  </Text>
                  {t.aka ? <Text style={styles.muted}>Also: {t.aka.join(', ')}</Text> : null}
                  <Text style={styles.text}>{t.definition}</Text>
                  {t.kinds ? (
                    <View style={styles.list}>
                      {t.kinds.map((kind) => (
                        <Text key={kind.name} style={styles.text}>
                          {'\u2022 '}
                          <Text style={styles.strong}>{kind.name}:</Text> {kind.meaning}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {t.otherMeanings ? (
                    <View style={styles.list}>
                      <Text style={styles.strong}>Elsewhere:</Text>
                      {t.otherMeanings.map((m) => (
                        <Text key={m} style={styles.text}>
                          {'\u2022 '}
                          {m}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </Card>
              </View>
            );
          })}
        </View>
      ))}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    section: { gap: 12, marginBottom: 24 },
    sectionHeading: { fontSize: 20, fontWeight: '600', color: theme.colorTextHeading },
    term: { fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    text: { fontSize: 16, lineHeight: 22, color: theme.colorText },
    muted: { fontSize: 15, color: theme.colorTextMuted },
    strong: { fontWeight: '600', color: theme.colorText },
    list: { gap: 6 },
    targeted: { borderColor: theme.colorAccent, borderWidth: 2 },
  });
