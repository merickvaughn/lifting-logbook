import { isWorkoutSlot, localToday } from '@lifting-logbook/core';
import type { SupplementCatalogEntry, SupplementItem, SupplementLabelLookupResponse } from '@lifting-logbook/types';
import { SUPPLEMENT_SLOTS, SUPPLEMENT_TEXT_MAX } from '@lifting-logbook/types/values';
import {
  AI_UNAVAILABLE,
  aiAnswerMessage,
  autofill,
  candidateItem,
  catalogFilledText,
  itemValues,
  missSentences,
  newDose,
  overlapsFor,
  presetValues,
  replacedText,
  replaceRows as replaceRowsFor,
  replaceValues,
  SHORT_NOTE_MAX,
  SLOT_OPTION_LABEL,
  suggestionEntry,
  tierFilledText,
  toBody,
  trackName,
  validate,
  withAiFill,
  withoutAiFill,
  withoutField,
  type AutofillField,
  type FormState,
  type FormValues,
  type Lookup,
  type Preset,
  type ReplaceHow,
  type Stack,
} from '@lifting-logbook/view-models/supplements';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { openInBrowser } from '../../open-in-browser';
import { logSupplementError } from '../../lib/logSupplementError';
import { supplementsChanged } from '../../lib/supplementsChanged';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { Chip } from '../Chip';
import { SegmentedControl } from '../SegmentedControl';
import { TextField } from '../TextField';
import { CheckRow } from './CheckRow';
import { Pill } from './SupplementRow';

/** `replace` is an Add that starts from `item`'s slot and day types and offers to replace it (#1411). */
export type FormMode = { kind: 'add'; preset: Preset } | { kind: 'edit'; item: SupplementItem } | { kind: 'replace'; item: SupplementItem };

type Props = {
  stack: Stack;
  mode: FormMode;
  /** The day type the list showed; the workout preset ticks it. */
  dayTypeId: string;
  /** Opened from an item's details, which Cancel returns to. */
  fromDetails?: boolean;
  /** Cancel: back to what opened the form. */
  onCancel: () => void;
  /** A save went through: what it did, in words, for the list to show. */
  onDone: (done: string) => void;
};

const LOOKUP_DELAY_MS = 250;

const STATUS_OPTIONS = [
  { value: 'active', label: 'Active (taking it)' },
  { value: 'pending', label: 'Pending' },
] as const;

const HOW_OPTIONS: readonly { value: ReplaceHow; label: string; hint: string }[] = [
  { value: 'pending', label: 'Move them to Pending', hint: 'Easy to switch back if this product disappears.' },
  { value: 'remove', label: 'Remove them', hint: 'Restorable from History.' },
];

/**
 * The Add/Edit supplement form on a phone (#3306): the web dialog's fields, catalog and suggestion
 * autofill, checks and messages, on a screen of its own. Typing a name looks it up in the shared
 * catalog, then (on an add) a product label, then offers an AI suggestion; each fills, in place,
 * the fields the lifter hasn't typed in. The rules are the web's, from
 * `@lifting-logbook/view-models/supplements`.
 */
export function SupplementForm({ stack, mode, dayTypeId, fromDetails = false, onCancel, onDone }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const editing = mode.kind === 'edit' ? mode.item : undefined;
  const replacing = mode.kind === 'replace' ? mode.item : undefined;
  const [form, setForm] = useState<FormState>(() => ({
    values: editing ? itemValues(editing) : replacing ? replaceValues(replacing, dayTypeId) : presetValues(mode.kind === 'add' ? mode.preset : 'daily', dayTypeId),
    suggested: new Set(),
  }));
  const { values, suggested, lookup, ai } = form;
  const setValues = (update: (v: FormValues) => FormValues) => setForm((f) => ({ ...f, values: update(f.values) }));
  const setLookup = (next: Lookup | undefined) => setForm((f) => ({ ...f, lookup: next }));
  // Fields the lifter has typed in; autofill leaves these alone. A replace keeps the replaced
  // item's slot and day types, as if the lifter had chosen them.
  const typed = useRef(new Set<string>(replacing ? ['slot'] : []));
  // The items on the stack when the form opened: an item this form adds isn't one to replace.
  const openedWith = useRef(new Set(stack.items.map((i) => i.id)));
  // Lookups already answered, by name; a label outage isn't kept, so the name is asked again.
  const answers = useRef(new Map<string, SupplementCatalogEntry[]>());
  const labelAnswers = useRef(new Map<string, SupplementLabelLookupResponse>());
  const latestName = useRef('');
  const [error, setError] = useState<string | undefined>();
  const [nameMissing, setNameMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Look the name up once the lifter pauses. An edit looks nothing up until the name changes.
  const name = values.name.trim();
  const editingName = editing?.name;
  useEffect(() => {
    latestName.current = name;
  }, [name]);
  useEffect(() => {
    if (name === '' || name === editingName) {
      setLookup(undefined);
      return;
    }
    let current = true;
    const fill = (entry: SupplementCatalogEntry, found: Pick<Lookup, 'entry' | 'suggested'>) =>
      setForm((f) => {
        const result = autofill(f.values, typed.current, entry, editing ? 'edit' : 'add', stack, dayTypeId);
        return {
          ...f,
          values: result.values,
          lookup: { name, ...found, filled: result.filled.length },
          suggested: new Set([...[...f.suggested].filter((field) => !typed.current.has(field)), ...result.filled]),
        };
      });
    // Tier 2, after a catalog miss on an add: the product label database.
    const labelTier = async (catalogFailed: boolean) => {
      let found = labelAnswers.current.get(name);
      if (!found) {
        try {
          found = await client.fetchSupplementLabelLookup(name);
        } catch (err) {
          if (!current) return;
          logSupplementError('labelLookup', err);
          return setLookup({ name, filled: 0, catalogFailed, label: 'unavailable' });
        }
        if (found.status === 'ready' || found.status === 'none') labelAnswers.current.set(name, found);
      }
      if (!current) return;
      const first = found.status === 'ready' ? found.suggestions[0] : undefined;
      if (first) fill(suggestionEntry(first), { suggested: { tier: 'label', suggestion: first } });
      else if (found.status === 'limited') setLookup({ name, filled: 0, catalogFailed, label: 'limited', retryAfterMinutes: found.retryAfterMinutes });
      else setLookup({ name, filled: 0, catalogFailed, label: found.status === 'none' ? 'none' : 'unavailable' });
    };
    const answered = (entries: SupplementCatalogEntry[]) => {
      if (!current) return;
      const entry = entries[0];
      if (entry) return fill(entry, { entry });
      setLookup({ name, filled: 0 });
      if (!editing) void labelTier(false);
    };
    const timer = setTimeout(() => {
      const known = answers.current.get(name);
      if (known) return answered(known);
      client.fetchSupplementCatalog(name).then(
        (entries) => {
          answers.current.set(name, entries);
          answered(entries);
        },
        (err: unknown) => {
          // A failed lookup only means no catalog autofill; an add goes on to the other tiers.
          if (!current) return;
          logSupplementError('catalogLookup', err);
          setLookup({ name, filled: 0, catalogFailed: true });
          if (!editing) void labelTier(true);
        },
      );
    }, LOOKUP_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [name, editingName, editing, stack, dayTypeId, client]);

  // The entry matched for the name as it is now; a match for an earlier name is never saved.
  const looked = lookup?.name === name ? lookup : undefined;
  const matched = looked?.entry;
  const aiFilled = ai !== undefined && ai.name === name;
  const suggestedBy = aiFilled ? ai.suggested : looked?.suggested;
  const filledCount = aiFilled ? ai.filled : looked?.filled ?? 0;
  const aiField = (field: AutofillField) => aiFilled && ai.fields.has(field);
  const [aiState, setAiState] = useState<{ name: string; busy: boolean; message?: string } | undefined>();
  const aiBusy = aiState?.name === name && aiState.busy;
  const offerAi = name !== '' && looked?.label !== undefined && !aiFilled;

  const { doses, status, protein } = values;
  const candidate = useMemo(
    () => candidateItem({ doses, status, protein }, matched ?? (suggestedBy && suggestionEntry(suggestedBy.suggestion))),
    [doses, status, protein, matched, suggestedBy],
  );
  const overlaps = useMemo(
    () => (editing ? [] : overlapsFor(candidate, stack.items.filter((i) => openedWith.current.has(i.id) && i.id !== replacing?.id))),
    [candidate, stack.items, editing, replacing?.id],
  );
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [how, setHow] = useState<ReplaceHow>('pending');
  const rows = useMemo(
    () => replaceRowsFor({ replacing, candidate, overlaps, ticks, status, dayTypeId, aiFilled }),
    [replacing, candidate, overlaps, ticks, status, dayTypeId, aiFilled],
  );
  // The add went through but dealing with the replaced items didn't: `ids` are the items left.
  const [added, setAdded] = useState<{ ids: string[]; how: ReplaceHow } | undefined>();

  /** Tier 3: asks the AI about the typed name, once tiers 1 and 2 have missed. */
  async function suggestWithAi() {
    if (aiBusy) return;
    const asked = name;
    setAiState({ name: asked, busy: true });
    const done = (message?: string) => setAiState((s) => (s?.name === asked ? { name: asked, busy: false, message } : s));
    try {
      const res = await client.fetchSupplementAiSuggestion(asked);
      // The lifter changed the name while waiting: the answer is about a name that's gone.
      if (latestName.current !== asked) return done();
      if (res.status === 'ready') {
        setForm((f) => withAiFill(f, typed.current, asked, res.suggestion, stack, dayTypeId));
        // The button pressed is gone; say what filled the form in its place.
        AccessibilityInfo.announceForAccessibility('The AI suggestion filled the form. Check it against your label.');
        return done();
      }
      done(aiAnswerMessage(res));
    } catch (err) {
      logSupplementError('aiSuggestion', err);
      done(AI_UNAVAILABLE);
    }
  }

  const typedIn = (field: AutofillField) => {
    typed.current.add(field);
    // A field the lifter changes is theirs: no longer the AI's, and kept if the name changes.
    setForm((f) => ({ ...f, suggested: withoutField(f.suggested, field), ai: f.ai && { ...f.ai, fields: withoutField(f.ai.fields, field) } }));
  };
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K], field?: AutofillField) => {
    if (field) typedIn(field);
    setValues((v) => ({ ...v, [key]: value }));
  };
  const setDose = (i: number, patch: Partial<FormValues['doses'][number]>, field?: AutofillField) => {
    if (field && i === 0) typedIn(field);
    setValues((v) => ({ ...v, doses: v.doses.map((d, n) => (n === i ? { ...d, ...patch } : d)) }));
  };
  const setLink = (i: number, patch: Partial<FormValues['links'][number]>) => {
    typedIn('links');
    setValues((v) => ({ ...v, links: v.links.map((l, n) => (n === i ? { ...l, ...patch, auto: false } : l)) }));
  };
  const setName = (next: string) => {
    if (next.trim() !== '') {
      setNameMissing(false);
      setError((e) => (e === 'Name is required.' ? undefined : e));
    }
    // A name away from the one the AI answered for takes back what the AI filled.
    setForm((f) => {
      const g = f.ai && next.trim() !== f.ai.name ? withoutAiFill(f) : f;
      return { ...g, values: { ...g.values, name: next, links: trackName(stack, g.values.links, next) } };
    });
  };

  // `busy` disables the buttons only from the next render, so two quick taps could both start a
  // write; an add sent twice is a duplicate item. This lets one write run at a time.
  const writing = useRef(false);
  const once = (write: () => Promise<void>) => async () => {
    if (writing.current) return;
    writing.current = true;
    try {
      await write();
    } finally {
      writing.current = false;
    }
  };

  async function submit() {
    const invalid = validate(values);
    setNameMissing(values.name.trim() === '');
    if (invalid) return setError(invalid);
    setBusy(true);
    setError(undefined);
    const ids = rows.filter((r) => r.on).map((r) => r.item.id);
    try {
      const body = toBody(values, { item: editing, entry: matched, suggested: suggestedBy });
      if (editing) await client.updateSupplementItem(editing.id, body, localToday());
      else await client.createSupplementItem(body, localToday());
    } catch (err) {
      logSupplementError(editing ? 'editItem' : 'addItem', err, editing ? { itemId: editing.id } : undefined);
      setError(`Couldn’t ${editing ? 'save' : 'add'} the supplement. What you entered is still here; try again.`);
      setBusy(false);
      return;
    }
    if (ids.length === 0) return onDone(`${editing ? 'Saved' : 'Added'} ${values.name.trim()}.`);
    await replaceThem(ids, how);
  }

  /** The second step of a replace: one write that moves or removes all of them, or none. */
  async function replaceThem(ids: string[], choice: ReplaceHow) {
    setBusy(true);
    setError(undefined);
    try {
      if (choice === 'pending') await client.setSupplementStatus(ids, 'pending', localToday());
      else await client.removeSupplementItems(ids, localToday());
      onDone(replacedText(values.name.trim(), ids.length, choice));
    } catch (err) {
      logSupplementError('replaceItems', err, { items: ids.length, how: choice });
      // The add went through, so the screens underneath read the stack again, as the web re-reads.
      supplementsChanged();
      setAdded({ ids, how: choice });
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    setBusy(true);
    setError(undefined);
    try {
      await client.removeSupplementItem(editing.id, localToday());
      onDone(`Removed ${editing.name}.`);
    } catch (err) {
      logSupplementError('removeItem', err, { itemId: editing.id });
      setError('Couldn’t remove the supplement. Try again.');
      setConfirmRemove(false);
      setBusy(false);
    }
  }

  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  const heading = (label: string) => (
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
      {label}
    </Text>
  );
  /** A field the AI filled says so; one filled by anything else says it's a suggestion. */
  const tagged = (label: string, field: AutofillField, show = true) =>
    show && aiField(field) ? `${label} · AI, unverified` : show && suggested.has(field) ? `${label} · suggested` : label;
  const banner = (body: string, color: 'info' | 'ai' | 'warn', extra?: ReactNode) => (
    <View
      style={{
        borderRadius: 8,
        padding: 12,
        gap: 4,
        borderLeftWidth: 4,
        borderLeftColor: color === 'ai' ? theme.colorAi : color === 'warn' ? theme.colorWarnBorder : theme.colorAccentMark,
        backgroundColor: color === 'warn' ? theme.colorWarnBg : theme.colorInfoBg,
      }}
    >
      <Text style={{ fontSize: 14, color: color === 'warn' ? theme.colorWarnText : theme.colorInfoText }}>{body}</Text>
      {extra}
    </View>
  );

  if (added) {
    return (
      <View style={{ gap: 16 }}>
        <Text accessibilityRole="alert" style={text}>
          Added {values.name.trim()}, but couldn’t {added.how === 'pending' ? 'move' : 'remove'} the items it replaces. None of them changed; you can try
          again.
        </Text>
        <Button label="Try again" disabled={busy} onPress={() => void once(() => replaceThem(added.ids, added.how))()} />
        <Button label="Close" variant="secondary" disabled={busy} onPress={() => onDone(`Added ${values.name.trim()}.`)} />
      </View>
    );
  }

  const missLine =
    name !== '' && looked && !looked.entry && !suggestedBy
      ? [...missSentences(looked, offerAi), ...(aiState?.name === name && (aiState.busy || aiState.message) ? [aiState.busy ? 'Asking the AI…' : aiState.message] : [])].join(' ')
      : undefined;

  return (
    <View style={{ gap: 16 }} accessibilityState={{ busy }}>
      <Text style={muted}>{editing ? 'Changes save to your stack' : 'Type a name. If it’s in the shared catalog, the rest fills in.'}</Text>
      {editing?.unverified ? banner('AI suggestion, not counted until you confirm it in the details.', 'ai') : null}

      {/* A mix's parts, and how to reach Split, which is on the details, not this form (#2341). */}
      {editing?.parts ?
        <View style={{ gap: 4 }}>
          {heading('In this mix')}
          {editing.parts.map((p) => (
            <Text key={p.itemId} style={text}>
              • {p.name}
            </Text>
          ))}
          <Text style={muted}>
            {fromDetails ?
              `To get these back as separate items, choose Cancel, then Split into ${editing.parts.length} items.`
            : `To get these back as separate items, go back, tap ${editing.name} and choose Split into ${editing.parts.length} items.`}
          </Text>
        </View>
      : null}

      <TextField
        label="Name"
        value={values.name}
        onChangeText={setName}
        maxLength={SUPPLEMENT_TEXT_MAX.name}
        placeholder="e.g. Creatine monohydrate"
        autoFocus={!editing}
        error={nameMissing ? 'Name is required.' : null}
      />
      {/* One live region, so each lookup answer is announced as it arrives. */}
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        {matched && filledCount > 0 ? banner(catalogFilledText(filledCount, editing !== undefined, 'label'), 'info') : null}
        {suggestedBy ?
          banner(
            tierFilledText(filledCount, suggestedBy.tier, 'label'),
            aiFilled ? 'ai' : 'info',
            suggestedBy.suggestion.sources.map((s) => (
              <Text
                key={s.url}
                accessibilityRole="link"
                accessibilityHint="Opens in your browser"
                onPress={() => openInBrowser(s.url)}
                style={{ fontSize: 14, color: theme.colorAccentText, textDecorationLine: 'underline', paddingVertical: 12 }}
              >
                {s.label} ↗
              </Text>
            )),
          )
        : null}
        {missLine === undefined ? null : banner(missLine, 'warn')}
      </View>
      {offerAi ? <Button label="Suggest with AI" variant="secondary" disabled={aiBusy} onPress={() => void suggestWithAi()} /> : null}

      <TextField
        label="Manufacturer"
        value={values.manufacturer}
        onChangeText={(v) => set('manufacturer', v)}
        maxLength={SUPPLEMENT_TEXT_MAX.name}
        placeholder="e.g. Thorne"
      />
      <TextField
        label={tagged('Key compound', 'keyCompound')}
        value={values.keyCompound}
        onChangeText={(v) => set('keyCompound', v, 'keyCompound')}
        maxLength={SUPPLEMENT_TEXT_MAX.name}
        placeholder="e.g. Anthocyanins, 300 mg caffeine"
      />
      <TextField
        label="Purpose (why you take it)"
        value={values.purpose}
        onChangeText={(v) => set('purpose', v)}
        maxLength={SUPPLEMENT_TEXT_MAX.text}
        placeholder="e.g. Strength and power"
      />

      <View style={{ gap: 12 }}>
        {heading('When and how much')}
        <Text style={muted}>Add a time for each time you take it.</Text>
        {values.doses.map((d, i) => (
          <DoseFields
            key={i}
            index={i}
            many={values.doses.length > 1}
            dose={d}
            stack={stack}
            slotLabel={i === 0 ? tagged('Slot', 'slot') : 'Slot'}
            amountLabel={i === 0 ? tagged('Amount', 'amount') : 'Amount'}
            onChange={(patch, field) => setDose(i, patch, field)}
            onRemove={() => setValues((v) => ({ ...v, doses: v.doses.filter((_, n) => n !== i) }))}
          />
        ))}
        <Button label="+ Add another time" variant="secondary" onPress={() => setValues((v) => ({ ...v, doses: [...v.doses, newDose(dayTypeId)] }))} />
      </View>

      <TextField
        label={tagged('Typical range', 'typicalRange')}
        value={values.typicalRange}
        onChangeText={(v) => set('typicalRange', v, 'typicalRange')}
        maxLength={SUPPLEMENT_TEXT_MAX.name}
        placeholder="e.g. 3–5 g"
      />
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>Status</Text>
        <SegmentedControl label="Status" options={STATUS_OPTIONS} value={values.status} onChange={(v) => set('status', v)} />
      </View>
      <TextField label={tagged('Timing', 'timing')} value={values.timing} onChangeText={(v) => set('timing', v, 'timing')} maxLength={SUPPLEMENT_TEXT_MAX.name} />
      <TextField
        label="Short note (your words, shown in the list)"
        value={values.shortNote}
        onChangeText={(v) => set('shortNote', v)}
        maxLength={SHORT_NOTE_MAX}
        placeholder="e.g. In broth"
      />
      <TextField
        label={editing?.parts ? 'Protein per serving (g), from its parts' : 'Protein per serving (g)'}
        value={values.protein}
        onChangeText={(v) => set('protein', v)}
        keyboardType="decimal-pad"
        placeholder="0"
        editable={editing?.parts === undefined}
      />
      <TextField label="Category" value={values.category} onChangeText={(v) => set('category', v)} maxLength={SUPPLEMENT_TEXT_MAX.name} />
      <TextField
        label="Long note (shown in the details)"
        value={values.longNote}
        onChangeText={(v) => set('longNote', v)}
        maxLength={SUPPLEMENT_TEXT_MAX.text}
        placeholder="What you’ve noticed, how it mixes, when to reorder..."
        multiline
      />

      <View style={{ gap: 12 }}>
        {heading(tagged('Product links', 'links'))}
        <Text style={muted}>Where you buy it; shown under “Where to buy”.</Text>
        {values.links.length === 0 ? <Text style={muted}>No links yet.</Text> : null}
        {values.links.map((l, i) => (
          <View key={i} style={{ gap: 8, paddingBottom: 8, borderBottomWidth: 1, borderColor: theme.colorBorder }}>
            <TextField
              label={`Store (link ${i + 1})`}
              value={l.label}
              onChangeText={(v) => setLink(i, { label: v })}
              maxLength={SUPPLEMENT_TEXT_MAX.linkLabel}
              placeholder="e.g. Amazon"
            />
            <TextField
              label={`Web address (link ${i + 1})`}
              value={l.url}
              onChangeText={(v) => setLink(i, { url: v })}
              maxLength={SUPPLEMENT_TEXT_MAX.text}
              placeholder="e.g. https://www.amazon.com/dp/…"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Button
              label="Remove link"
              accessibilityLabel={`Remove link ${i + 1}`}
              variant="secondary"
              onPress={() => {
                typedIn('links');
                setValues((v) => ({ ...v, links: v.links.filter((_, n) => n !== i) }));
              }}
            />
          </View>
        ))}
        <Button
          label="+ Add link"
          variant="secondary"
          onPress={() => {
            typedIn('links');
            setValues((v) => ({ ...v, links: [...v.links, { label: '', url: '', auto: false }] }));
          }}
        />
      </View>

      {rows.length > 0 ?
        <View style={{ gap: 8 }} testID="supplement-replace">
          {heading('Replace what you already take?')}
          {rows.map((r) => (
            <CheckRow
              key={r.item.id}
              label={`${r.item.name}${r.sameSlot ? ', same slot' : ''}. ${r.line}`}
              checked={r.on}
              onPress={() => setTicks((t) => ({ ...t, [r.item.id]: !r.on }))}
            >
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <Text style={[text, { fontWeight: '600' }]}>{r.item.name}</Text>
                {r.sameSlot ? <Pill label="same slot" strong /> : null}
              </View>
              <Text style={muted}>{r.line}</Text>
            </CheckRow>
          ))}
          <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>What to do with them</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="What to do with them" style={{ gap: 8 }}>
            {HOW_OPTIONS.map((o) => (
              <View key={o.value} style={{ gap: 2 }}>
                <View style={{ flexDirection: 'row' }}>
                  <Chip label={o.label} role="radio" on={how === o.value} onPress={() => setHow(o.value)} />
                </View>
                <Text style={muted}>{o.hint}</Text>
              </View>
            ))}
          </View>
        </View>
      : null}

      {error === undefined ? null
      : nameMissing && error === 'Name is required.' ?
        // The name field, screens above Add, announces its error; the foot only says where it is.
        <Text style={{ fontSize: 14, color: theme.colorErrorText }}>Name is required: add one at the top of the form.</Text>
      : <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error}
        </Text>
      }
      <Button label={editing ? 'Save' : 'Add'} disabled={busy} onPress={() => void once(submit)()} />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
      {editing ?
        <Button label={confirmRemove ? 'Tap again to remove' : 'Remove'} variant="secondary" disabled={busy} onPress={() => (confirmRemove ? void once(remove)() : setConfirmRemove(true))} />
      : null}
    </View>
  );
}

/** One "when and how much" row: its slot, amount, servings and day types. */
function DoseFields({
  index,
  many,
  dose,
  stack,
  slotLabel,
  amountLabel,
  onChange,
  onRemove,
}: {
  index: number;
  many: boolean;
  dose: FormValues['doses'][number];
  stack: Stack;
  slotLabel: string;
  amountLabel: string;
  onChange: (patch: Partial<FormValues['doses'][number]>, field?: AutofillField) => void;
  onRemove: () => void;
}) {
  const { theme } = useTheme();
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  const which = many ? ` (time ${index + 1})` : '';
  const hint = !isWorkoutSlot(dose.slot) ? 'None ticked = every day.' : dose.dayTypes.length === 0 ? 'Pick at least one.' : undefined;
  return (
    <View style={{ gap: 8, paddingBottom: 12, borderBottomWidth: 1, borderColor: theme.colorBorder }}>
      <ChoiceSheet
        label={`${slotLabel}${which}`}
        options={SUPPLEMENT_SLOTS.map((s) => ({ value: s, label: SLOT_OPTION_LABEL[s] }))}
        value={dose.slot}
        onChange={(v) => onChange({ slot: SUPPLEMENT_SLOTS.find((s) => s === v) ?? dose.slot }, 'slot')}
      />
      <TextField
        label={`${amountLabel}${which}`}
        value={dose.amount}
        onChangeText={(v) => onChange({ amount: v }, 'amount')}
        maxLength={SUPPLEMENT_TEXT_MAX.name}
        placeholder="e.g. 5 g"
      />
      <TextField label={`Servings${which}`} value={dose.servings} onChangeText={(v) => onChange({ servings: v })} keyboardType="decimal-pad" />
      {stack.dayTypes.length > 0 ?
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>Day types{which}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {stack.dayTypes.map((t) => {
              const on = dose.dayTypes.includes(t.id);
              return (
                <Chip
                  key={t.id}
                  label={t.name}
                  on={on}
                  onPress={() => onChange({ dayTypes: on ? dose.dayTypes.filter((x) => x !== t.id) : [...dose.dayTypes, t.id] })}
                />
              );
            })}
          </View>
          {hint === undefined ? null : <Text style={muted}>{hint}</Text>}
        </View>
      : null}
      <Button label="Remove this time" accessibilityLabel={`Remove dose ${index + 1}`} variant="secondary" disabled={!many} onPress={onRemove} />
    </View>
  );
}
