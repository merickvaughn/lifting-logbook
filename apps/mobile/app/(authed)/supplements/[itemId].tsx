import { ADVISORY_INGREDIENTS, itemIngredients, supplementSourceUrl } from '@lifting-logbook/core';
import type { SupplementItem } from '@lifting-logbook/types';
import {
  buildView,
  ingredientName,
  linkHost,
  NO_DAY_TYPE,
  num,
  overlapRows,
  placementDays,
  SLOT_LABEL,
  storeName,
  suggestedSearch,
  type Stack as SupplementStack,
} from '@lifting-logbook/view-models/supplements';
import { Stack, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { Pill } from '../../../components/supplements/SupplementRow';
import { openInBrowser } from '../../../open-in-browser';
import { useOpenWeb } from '../../../open-web';
import { useSupplements } from '../../../lib/useSupplements';
import { useTheme } from '../../../theme';

const EVIDENCE_LABEL = { strong: 'Strong evidence', moderate: 'Moderate evidence', limited: 'Limited evidence' } as const;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * An item's details (#3305), the web page's detail panel read-only: how it's taken, what's in it,
 * where to buy it, its label, what it overlaps on the day type the list showed, and the reference
 * notes. Changing it is on the web for now.
 */
export default function SupplementDetailScreen() {
  const { theme, scheme } = useTheme();
  const params = useLocalSearchParams<{ itemId?: string | string[]; dayType?: string | string[] }>();
  const itemId = one(params.itemId) ?? '';
  const state = useSupplements();
  const item = state.status === 'loaded' ? state.stack.items.find((i) => i.id === itemId) : undefined;
  return (
    <Screen testID="supplement-detail-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title: item?.name ?? 'Supplement' }} />
      {state.status !== 'loaded' ?
        <LoadState
          status={state.status}
          loadingLabel="Loading this supplement"
          errorMessage="Couldn’t load your supplements. Try again in a moment."
          onRetry={state.reload}
        />
      : item === undefined ?
        <Text style={{ fontSize: 16, color: theme.colorText }}>This item isn’t in your supplements any more.</Text>
      : <Detail stack={state.stack} item={item} dayTypeId={one(params.dayType) ?? ''} />}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function Detail({ stack, item, dayTypeId }: { stack: SupplementStack; item: SupplementItem; dayTypeId: string }) {
  const { theme } = useTheme();
  const openWeb = useOpenWeb();
  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  const dayType = stack.dayTypes.find((d) => d.id === dayTypeId) ?? (stack.dayTypes.length === 0 ? NO_DAY_TYPE : undefined);
  const notes = buildView(stack, dayTypeId).notesByItem.get(item.id) ?? [];
  const reference = item.reference;
  const suggestion = suggestedSearch(stack, item);
  const slots = [...new Set(item.doses.map((d) => SLOT_LABEL[d.slot]))].join(' · ');
  const ingredients = itemIngredients(item);
  const parts = item.parts ?? [];
  const overlaps = overlapRows(stack, item, dayTypeId);
  const protein = ingredients.filter((i) => i.key === 'protein').reduce((n, i) => n + i.amount, 0);

  const section = (title: string, children: ReactNode, testID?: string) => (
    <Card testID={testID}>
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
        {title}
      </Text>
      {children}
    </Card>
  );
  const fact = (label: string, value: ReactNode) => (
    <View key={label} style={{ gap: 2 }}>
      <Text style={muted}>{label}</Text>
      {typeof value === 'string' ? <Text style={text}>{value}</Text> : value}
    </View>
  );
  const link = (label: string, url: string) => (
    <Text
      accessibilityRole="link"
      accessibilityHint="Opens in your browser"
      onPress={() => openInBrowser(url)}
      style={{ fontSize: 16, color: theme.colorAccentText, textDecorationLine: 'underline', paddingVertical: 12 }}
    >
      {label} ↗
    </Text>
  );
  const tableRow = (key: string, cells: ReactNode[], highlighted = false) => (
    <View
      key={key}
      style={{
        flexDirection: 'row',
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 4,
        borderBottomWidth: 1,
        borderColor: theme.colorBorder,
        backgroundColor: highlighted ? theme.colorWarnBg : 'transparent',
      }}
    >
      {cells.map((c, i) => (
        <View key={i} style={{ flex: i === 0 ? 2 : 1 }}>
          {typeof c === 'string' ? <Text style={text}>{c}</Text> : c}
        </View>
      ))}
    </View>
  );
  const header = (cells: string[]) =>
    tableRow(
      'header',
      cells.map((c) => (
        <Text key={c} style={{ fontSize: 14, fontWeight: '700', color: theme.colorTextHeading }}>
          {c}
        </Text>
      )),
    );

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: theme.colorTextHeading }}>
          {item.name}
        </Text>
        {item.category || slots ? <Text style={muted}>{item.category || slots}</Text> : null}
        {/* A pending item is set aside, which the panel didn't say (#1884). */}
        {item.status === 'pending' ?
          <Text style={muted}>Pending: not in your stack. To take it, choose Edit stack, then Start, on the web.</Text>
        : null}
      </View>

      {item.unverified ?
        <View style={{ backgroundColor: theme.colorInfoBg, borderRadius: 8, padding: 12 }}>
          <Text style={{ fontSize: 14, color: theme.colorInfoText }}>
            <Text style={{ fontWeight: '700' }}>AI · unverified </Text>
            Not counted in your totals, protein or advisories until you confirm it against the product’s label, on the web.
          </Text>
        </View>
      : null}

      {notes.length > 0 ?
        section(
          'Worth a look',
          notes.map((n) => (
            <View key={n.rule} style={{ backgroundColor: theme.colorWarnBg, borderRadius: 8, padding: 12 }}>
              <Text style={{ fontSize: 14, color: theme.colorText }}>
                <Text style={{ fontWeight: '700' }}>{n.line}.</Text> {n.explanation}
              </Text>
            </View>
          )),
        )
      : null}

      {section(
        'How you take it',
        <>
          {item.manufacturer ? fact('Manufacturer', item.manufacturer) : null}
          {item.keyCompound ? fact('Key compound', item.keyCompound) : null}
          {item.purpose ? fact('Purpose', item.purpose) : null}
          {fact(
            'Dose',
            item.doses.length === 0 ?
              <Text style={[text, { fontStyle: 'italic' }]}>no dose yet</Text>
            : <View>
                {item.doses.map((d, i) => (
                  <Text key={i} style={text}>
                    {d.amount.trim() ? d.amount : <Text style={{ fontStyle: 'italic' }}>no amount yet</Text>} · {SLOT_LABEL[d.slot]}
                    {placementDays(d, stack.dayTypes)}
                  </Text>
                ))}
              </View>,
          )}
          {fact('Timing', item.timing.trim() || '—')}
          {protein > 0 ? fact('Protein', `${num(protein)} g per serving`) : null}
          {item.shortNote ? fact('Note', <Text style={[text, { fontStyle: 'italic' }]}>{item.shortNote}</Text>) : null}
        </>,
      )}

      {parts.length > 0 ?
        section(
          'In this mix',
          <>
            {parts.map((p) => (
              <Text key={p.itemId} style={text}>
                • {p.name}
              </Text>
            ))}
            <Text style={muted}>Splitting it back into its parts is on the web for now.</Text>
          </>,
        )
      : null}

      {section(
        'Where to buy',
        <>
          {item.links.map((l, n) => {
            const host = linkHost(l.url);
            // Only a link with an http(s) host opens; anything else is shown as the text it is.
            return host ?
                <View key={n}>
                  {link(l.label || storeName(host), l.url)}
                  <Text style={muted}>{host}</Text>
                </View>
              : <Text key={n} style={text}>
                  {l.url}
                </Text>;
          })}
          {suggestion ?
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {link(`Search ${suggestion.store}`, suggestion.url)}
                <Pill label="suggested" />
              </View>
              <Text style={muted}>No link saved yet, so this searches the store you usually use.</Text>
            </>
          : null}
          {item.links.length === 0 && !suggestion ? <Text style={muted}>No link saved.</Text> : null}
        </>,
      )}

      {item.longNote ? <Text style={text}>{item.longNote}</Text> : null}

      {section(
        ingredients.some((i) => i.key === 'protein') ? 'Nutrition facts' : 'Supplement facts',
        ingredients.length === 0 ?
          <Text style={muted}>No label entered yet.</Text>
        : <>
            <View>
              {header(['Ingredient', 'Amount'])}
              {ingredients.map((i, n) =>
                tableRow(
                  `${i.key}-${n}`,
                  [ingredientName(i.key), `${num(i.amount)} ${i.unit}`],
                  // Tint the ingredients an advisory on this item reads.
                  notes.some((note) => ADVISORY_INGREDIENTS[note.rule].includes(i.key)),
                ),
              )}
            </View>
            <Text style={muted}>Highlighted rows feed advisories. Formulas change between batches and flavors, so check your tub.</Text>
          </>,
        'supplement-facts',
      )}

      {overlaps.length > 0 && dayType ?
        section(
          `Overlaps · ${dayType.name}`,
          <>
            <Text style={muted}>
              Day total = everything you take {dayType === NO_DAY_TYPE ? 'in a day' : `on a ${dayType.name.toLowerCase()}`}.
            </Text>
            <View>
              {header(['Ingredient', 'This item', 'Day total'])}
              {overlaps.map((o) =>
                tableRow(o.key, [
                  <View key="name">
                    <Text style={text}>{o.name}</Text>
                    <Text style={muted}>Also from {o.others}</Text>
                  </View>,
                  o.thisItem,
                  <Text key="total" style={[text, { fontWeight: '700' }]}>
                    {o.dayTotal}
                  </Text>,
                ]),
              )}
            </View>
          </>,
        )
      : null}

      {reference ?
        <>
          {section(
            'Why athletes take it',
            reference.uses.map((u) => (
              <Text key={u} style={text}>
                • {u}
              </Text>
            )),
          )}
          {section(
            'Evidence',
            <>
              <View style={{ flexDirection: 'row' }}>
                <Pill label={EVIDENCE_LABEL[reference.evidence.level]} strong={reference.evidence.level === 'strong'} />
              </View>
              <Text style={text}>{reference.evidence.reason}</Text>
            </>,
          )}
          {reference.cautions.length > 0 ?
            section(
              'Good to know',
              reference.cautions.map((c) => (
                <Text key={c} style={text}>
                  • {c}
                </Text>
              )),
            )
          : null}
          {section(
            'Sources',
            reference.sources.flatMap((key) => {
              const url = supplementSourceUrl(key);
              return url ? [<View key={key}>{link(url.replace(/^https?:\/\//, ''), url)}</View>] : [];
            }),
          )}
        </>
      : null}

      <Card>
        <Text style={text}>Editing, replacing, confirming or splitting an item is on the web for now.</Text>
        <View>
          <Button label="Open Supplements on the web" variant="secondary" opensBrowser onPress={() => openWeb('/supplements')} />
        </View>
      </Card>
    </View>
  );
}
