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
import { localToday } from '@lifting-logbook/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { Pill } from '../../../components/supplements/SupplementRow';
import { useApiClient } from '../../../api';
import { openInBrowser } from '../../../open-in-browser';
import { logSupplementError } from '../../../lib/logSupplementError';
import { supplementsChanged } from '../../../lib/supplementsChanged';
import { useSupplements } from '../../../lib/useSupplements';
import { useTheme } from '../../../theme';

const EVIDENCE_LABEL = { strong: 'Strong evidence', moderate: 'Moderate evidence', limited: 'Limited evidence' } as const;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The details screen's writes. */
type Action = 'keep' | 'confirm' | 'split';

/**
 * An item's details (#3305), the web page's detail panel: how it's taken, what's in it, where to
 * buy it, its label, what it overlaps on the day type the list showed, and the reference notes.
 * Edit and Replace with… open the form; Confirm, Keep and Split save here (#3306).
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
  const client = useApiClient();
  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  const dayType = stack.dayTypes.find((d) => d.id === dayTypeId) ?? (stack.dayTypes.length === 0 ? NO_DAY_TYPE : undefined);
  const notes = buildView(stack, dayTypeId).notesByItem.get(item.id) ?? [];
  const reference = item.reference;
  const suggestion = suggestedSearch(stack, item);
  const slots = [...new Set(item.doses.map((d) => SLOT_LABEL[d.slot]))].join(' · ');
  const ingredients = itemIngredients(item);
  // The ingredients an advisory on this item reads, which the label tints.
  const feedsAdvisory = (key: string) => notes.some((note) => ADVISORY_INGREDIENTS[note.rule].includes(key));
  const parts = item.parts ?? [];
  const overlaps = overlapRows(stack, item, dayTypeId);
  const protein = ingredients.filter((i) => i.key === 'protein').reduce((n, i) => n + i.amount, 0);

  // One action at a time: which is running, and which last failed.
  const [action, setAction] = useState<{ busy?: Action; failed?: Action }>({});
  // Confirm went through: the button stays off until the re-read, verified item replaces this one.
  const [confirmed, setConfirmed] = useState(false);
  // `action.busy` disables the buttons only from the next render; this stops a second quick tap.
  const writing = useRef(false);

  const openForm = (kind: 'edit' | 'replace') =>
    router.push({ pathname: '/supplements/form', params: { kind, itemId: item.id, dayType: dayTypeId, from: 'details' } });

  /** Runs one write; on failure, logs it under `operation` and marks `kind` failed. */
  async function run(kind: Action, operation: string, write: () => Promise<void>, onFail?: () => void) {
    if (writing.current) return;
    writing.current = true;
    setAction({ busy: kind });
    try {
      await write();
      setAction({});
    } catch (err) {
      logSupplementError(operation, err, { itemId: item.id });
      onFail?.();
      setAction({ failed: kind });
    } finally {
      writing.current = false;
    }
  }

  /** Saves the suggested store search as the item's link. */
  const keep = () =>
    suggestion &&
    run('keep', 'keepLink', async () => {
      await client.updateSupplementItem(item.id, { links: [{ label: '', url: suggestion.url }] }, localToday());
      supplementsChanged();
    });

  /** Counts the item: it was saved unverified, and the lifter has now checked it against their label (#1381). */
  const confirm = () =>
    run('confirm', 'confirmItem', async () => {
      await client.updateSupplementItem(item.id, { unverified: false }, localToday());
      setConfirmed(true);
      AccessibilityInfo.announceForAccessibility('Confirmed. It now counts in your totals.');
      supplementsChanged();
    });

  /** Splits a mix back into its parts (#2314); the mix is gone, so back to the list, which says so. */
  const split = (count: number) =>
    run(
      'split',
      'splitMix',
      async () => {
        await client.splitSupplementMix(item.id, localToday());
        supplementsChanged(`Split ${item.name} into ${count} items.`);
        router.dismissTo('/supplements');
      },
      // A lost response can hide a split that went through, so show the stack as it is now.
      () => supplementsChanged(),
    );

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
          <Text style={muted}>Pending: not in your stack. To take it, choose Edit, then Active (taking it).</Text>
        : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Button label="Replace with…" variant="secondary" onPress={() => openForm('replace')} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Edit" variant="secondary" onPress={() => openForm('edit')} />
        </View>
      </View>

      {item.unverified ?
        <View style={{ backgroundColor: theme.colorInfoBg, borderRadius: 8, padding: 12, gap: 12 }}>
          <Text style={{ fontSize: 14, color: theme.colorInfoText }}>
            <Text style={{ fontWeight: '700' }}>AI · unverified </Text>
            Not counted in your totals, protein or advisories until you confirm it against the product’s label.
          </Text>
          <Button label="Confirm" disabled={action.busy !== undefined || confirmed} onPress={() => void confirm()} />
          {action.failed === 'confirm' ?
            <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
              Couldn’t confirm the item. Try again.
            </Text>
          : null}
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
            <Text style={muted}>Splitting puts each one back as its own item, with its own doses.</Text>
            <Button label={`Split into ${parts.length} items`} variant="secondary" disabled={action.busy !== undefined} onPress={() => void split(parts.length)} />
            {action.failed === 'split' ?
              <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
                Couldn’t split {item.name}. Check the list, then try again.
              </Text>
            : null}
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
              <Button label="Keep" accessibilityLabel={`Keep the ${suggestion.store} search`} variant="secondary" disabled={action.busy !== undefined} onPress={() => void keep()} />
              <Text style={muted}>No link saved yet, so this searches the store you usually use. Keep it, or edit the item to paste the exact product.</Text>
              {action.failed === 'keep' ?
                <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
                  Couldn’t save the link. Try again.
                </Text>
              : null}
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
                tableRow(`${i.key}-${n}`, [ingredientName(i.key), `${num(i.amount)} ${i.unit}`], feedsAdvisory(i.key)),
              )}
            </View>
            <Text style={muted}>
              {/* Named only when a row is tinted, so the line never points at nothing. */}
              {ingredients.some((i) => feedsAdvisory(i.key)) ? 'Highlighted rows feed advisories. ' : ''}Formulas change between
              batches and flavors, so check your tub.
            </Text>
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

    </View>
  );
}
