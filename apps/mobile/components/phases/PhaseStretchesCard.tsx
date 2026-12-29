import { ApiClientError } from '@lifting-logbook/api-client';
import { localToday } from '@lifting-logbook/core';
import type { CreateFocusBlockRequest, FocusBlockResponse, PhaseSetting, PhaseStretchResponse } from '@lifting-logbook/types';
import {
  leftoverFocusBlocks,
  PHASE_BLOCKS_TIMEOUT_MS,
  phaseFocusBlock,
  phaseQuality,
} from '@lifting-logbook/view-models/phaseFocus';
import {
  DIET_PHASE_LABELS,
  PHASE_SETTING_LABELS,
  TRAINING_PHASE_LABELS,
  addPhaseHint,
  addedFocusBlockStatus,
  deletedPhaseStatus,
  endedStretch,
  newestFirst,
  overlapMessage,
  phaseDraftProblem,
  phaseNoun,
  savedPhaseStatus,
  stretchInTheWay,
  stretchLabel,
  stretchSpan,
  withLeftoverBlocks,
  type PhaseDraft,
  type PhaseField,
  type PhaseStatus,
} from '@lifting-logbook/view-models/phases';
import { useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { dateKeyboard } from '../../lib/dateKeyboard';
import { useOpenWeb } from '../../open-web';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { ChoiceSheet } from '../ChoiceSheet';
import { TextField } from '../TextField';
import { PhaseFocusOffer } from './PhaseFocusOffer';

const LABELS: Record<PhaseSetting, Record<string, string>> = { diet: DIET_PHASE_LABELS, training: TRAINING_PHASE_LABELS };

type Props = { setting: PhaseSetting; initialStretches: PhaseStretchResponse[] };

/**
 * One setting's stretches on Settings → Phases (#3166), as the web's `PhaseStretchesEditor`: listed
 * newest first, with Add, Edit and Delete (asked first). The API decides, and the web may have
 * changed what it holds, so after an add or a refusal the card reads the list back: an add may have
 * ended an open stretch the day before, and a refusal names the stretch in the way. A saved training
 * phase that suggests a focus block offers it.
 */
export function PhaseStretchesCard({ setting, initialStretches }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const openWeb = useOpenWeb();
  const [stretches, setStretches] = useState(() => newestFirst(initialStretches));
  const [draft, setDraft] = useState<PhaseDraft | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: PhaseField } | null>(null);
  const [status, setStatus] = useState<PhaseStatus | null>(null);
  const [offer, setOffer] = useState<{ stretch: PhaseStretchResponse; block: CreateFocusBlockRequest } | null>(null);
  const heading = PHASE_SETTING_LABELS[setting];
  const noun = phaseNoun(setting);
  const options = Object.entries(LABELS[setting]).map(([value, label]) => ({ value, label }));
  // See it on Focus work opens the web, where blocks and phases can change; read the list again when
  // the lifter comes back, so the next save or delete starts from what is stored (#3271 review). Only
  // after that link, so a trip to another app never resets a form being filled in.
  const leftForWeb = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !leftForWeb.current) return;
      leftForWeb.current = false;
      client.fetchPhaseStretches().then(
        (all) => setStretches(newestFirst(all.filter((s) => s.setting === setting))),
        () => undefined, // the list on screen stays; the next save reads it back anyway
      );
    });
    return () => subscription.remove();
  }, [client, setting]);

  function edit(next: PhaseDraft | null) {
    setDraft(next);
    setConfirmingDelete(null);
    setError(null);
    setStatus(null);
    setOffer(null);
  }

  /** This setting's stretches as stored now, newest first, or `null` when they can't be read. */
  async function reread(): Promise<PhaseStretchResponse[] | null> {
    try {
      return newestFirst((await client.fetchPhaseStretches()).filter((s) => s.setting === setting));
    } catch {
      return null;
    }
  }

  /** The lifter's focus blocks, or `null` when they can't be read in time: nothing is then said about them. */
  function readBlocks(today: string): Promise<FocusBlockResponse[] | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), PHASE_BLOCKS_TIMEOUT_MS);
    });
    // The api-client takes no AbortSignal, so a late read finishes unused, as on the web (#3271 review).
    // fallback-covered-by: apps/mobile/phases.test.tsx
    const read = client.fetchFocusBlocks(today).catch(() => null);
    return Promise.race([read, late]).finally(() => clearTimeout(timer));
  }

  async function save() {
    if (!draft) return;
    const wrong = phaseDraftProblem(draft, setting);
    if (wrong) {
      setError(wrong);
      return;
    }
    const body = { phase: draft.phase, startDate: draft.startDate, endDate: draft.endDate === '' ? null : draft.endDate };
    setBusy(true);
    setError(null);
    try {
      const result =
        draft.id === null ? await client.createPhaseStretch({ setting, ...body }) : await client.updatePhaseStretch(draft.id, body);
      if (!result.ok) {
        // Name the stretch in the way only from the list as stored now. Without one, the API's message stands.
        const fresh = await reread();
        if (fresh) setStretches(fresh);
        const inTheWay = fresh && stretchInTheWay(fresh, setting, body, draft.id ?? undefined);
        setError({ message: overlapMessage(inTheWay, result.conflictMessage), field: 'start' });
        return;
      }
      const saved = result.data;
      const today = localToday();
      // The phase this save may have changed: the one edited, or the open one an add may have ended.
      const touched = (s: PhaseStretchResponse) => (draft.id === null ? s.endDate === null : s.id === draft.id);
      const needsBlocks = phaseQuality(saved) !== null || stretches.some((s) => touched(s) && phaseQuality(s) !== null);
      const [fresh, blocks] = await Promise.all([draft.id === null ? reread() : null, needsBlocks ? readBlocks(today) : null]);
      const ended = fresh && endedStretch(stretches, fresh, saved);
      const block = blocks && phaseFocusBlock(saved, blocks, today);
      const now = fresh ?? newestFirst([...stretches.filter((s) => s.id !== saved.id), saved]);
      const before = stretches.find((s) => s.id === (ended ? ended.id : draft.id));
      setStretches(now);
      edit(null);
      if (block) setOffer({ stretch: saved, block });
      setStatus(
        withLeftoverBlocks(
          savedPhaseStatus(saved, { ended: ended || undefined, listUnread: draft.id === null && !fresh }),
          before && blocks ? leftoverFocusBlocks(before, now, blocks, today) : [],
        ),
      );
    } catch (err) {
      if (draft.id !== null && err instanceof ApiClientError && err.status === 404) {
        // Deleted elsewhere, such as on the web: a retry can't succeed, so it leaves the list.
        const gone = draft.id;
        setStretches((list) => list.filter((s) => s.id !== gone));
        edit(null);
        setError({ message: `That ${noun} was deleted elsewhere, so it wasn’t saved.` });
        return;
      }
      setError({
        message: err instanceof ApiClientError && err.status === 400 ? err.message : `Couldn’t save the ${noun}. Try again.`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove(stretch: PhaseStretchResponse) {
    setBusy(true);
    setError(null);
    try {
      await client.deletePhaseStretch(stretch.id);
      const today = localToday();
      const blocks = phaseQuality(stretch) ? await readBlocks(today) : null;
      const now = stretches.filter((s) => s.id !== stretch.id);
      setStretches(now);
      setConfirmingDelete(null);
      setOffer(null);
      setStatus(withLeftoverBlocks(deletedPhaseStatus(stretch), blocks ? leftoverFocusBlocks(stretch, now, blocks, today) : []));
      if (draft?.id === stretch.id) setDraft(null);
    } catch {
      setError({ message: `Couldn’t delete the ${noun}. Try again.` });
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (field: PhaseField) => (error?.field === field ? error.message : null);
  /** The focus block the status line names, to open on the web's Focus work. */
  const linked = status ? status.block : null;
  const muted = { fontSize: 14, color: theme.colorTextMuted };

  return (
    <Card testID={`phases-${setting}`}>
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: theme.colorTextHeading }}>
        {heading}
      </Text>

      {stretches.length === 0 ?
        <Text style={{ fontSize: 16, color: theme.colorText }}>No {noun}s yet.</Text>
      : stretches.map((s) => {
          const label = `${stretchLabel(s)}, ${stretchSpan(s)}`;
          return (
            <View key={s.id} style={{ gap: 8 }} testID={`phase-${s.id}`}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6 }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: theme.colorText }}>{stretchLabel(s)}</Text>
                <Text style={{ fontSize: 16, color: theme.colorText }}>{stretchSpan(s)}</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                {/* While a delete is being confirmed, only its two answers show, so they fit a phone's row. */}
                {confirmingDelete === s.id ? null : (
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Edit"
                      variant="secondary"
                      accessibilityLabel={`Edit ${label}`}
                      disabled={busy}
                      onPress={() => edit({ id: s.id, phase: s.phase, startDate: s.startDate, endDate: s.endDate ?? '' })}
                    />
                  </View>
                )}
                {confirmingDelete === s.id ?
                  <>
                    <View style={{ flex: 1 }}>
                      <Button label="Yes, delete" accessibilityLabel={`Yes, delete ${label}`} disabled={busy} onPress={() => remove(s)} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button label="Keep it" variant="secondary" disabled={busy} onPress={() => setConfirmingDelete(null)} />
                    </View>
                  </>
                : <View style={{ flex: 1 }}>
                    <Button
                      label="Delete"
                      variant="secondary"
                      accessibilityLabel={`Delete ${label}`}
                      disabled={busy}
                      onPress={() => {
                        setConfirmingDelete(s.id);
                        setError(null);
                      }}
                    />
                  </View>
                }
              </View>
            </View>
          );
        })
      }

      {draft === null ?
        <Button
          label={`Add ${noun}`}
          variant="secondary"
          disabled={busy}
          onPress={() => edit({ id: null, phase: '', startDate: '', endDate: '' })}
        />
      : <View style={{ gap: 12 }} accessibilityLabel={draft.id === null ? `New ${noun}` : `Edit ${noun}`}>
          {/* Said on screen too, so an open Edit form doesn't read as a second Add (usability run). */}
          <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: theme.colorTextHeading }}>
            {draft.id === null ? `New ${noun}` : `Edit ${noun}`}
          </Text>
          <ChoiceSheet
            label={heading}
            options={options}
            value={draft.phase}
            onChange={(phase) => setDraft({ ...draft, phase })}
          />
          {fieldError('phase') ?
            <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorError }}>
              {fieldError('phase')}
            </Text>
          : null}
          <TextField
            label="Start date (YYYY-MM-DD)"
            value={draft.startDate}
            onChangeText={(startDate) => setDraft({ ...draft, startDate: startDate.trim() })}
            placeholder={localToday()}
            keyboardType={dateKeyboard()}
            error={fieldError('start')}
          />
          <TextField
            label="End date (leave blank if it’s still going)"
            value={draft.endDate}
            onChangeText={(endDate) => setDraft({ ...draft, endDate: endDate.trim() })}
            keyboardType={dateKeyboard()}
            error={fieldError('end')}
          />
          {draft.id === null ? <Text style={muted}>{addPhaseHint(setting)}</Text> : null}
          {error && !error.field ?
            <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorError }}>
              {error.message}
            </Text>
          : null}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Button label={busy ? 'Saving…' : `Save ${noun}`} onPress={save} disabled={busy} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Cancel" variant="secondary" onPress={() => edit(null)} disabled={busy} />
            </View>
          </View>
        </View>
      }

      {status ?
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 16, color: theme.colorText }}>
          {status.text}
        </Text>
      : null}
      {linked ?
        <Button
          label={linked.text}
          variant="secondary"
          opensBrowser
          onPress={() => {
            leftForWeb.current = true;
            openWeb(`/programs/focus?block=${encodeURIComponent(linked.id)}`);
          }}
        />
      : null}
      {offer ?
        <PhaseFocusOffer
          key={offer.stretch.id}
          {...offer}
          disabled={busy}
          onBusy={setBusy}
          onAdded={(created) => {
            setOffer(null);
            setStatus(addedFocusBlockStatus(created));
          }}
          onDecline={() => setOffer(null)}
        />
      : null}
      {draft === null && error ?
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorError }}>
          {error.message}
        </Text>
      : null}
    </Card>
  );
}
