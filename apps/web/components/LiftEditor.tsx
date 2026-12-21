'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiClientError } from '@lifting-logbook/api-client';
import { patchLiftMetadata } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { savedLiftHref } from '@/lib/savedLiftFlag';
import { EMPTY_PROGRESSION_DRAFT, parseProgressionDraft, progressionDraft } from '@lifting-logbook/view-models';
import { canonicalMuscleGroup, type ResolvedMuscleTargets } from '@lifting-logbook/core';
import type { LiftMetadataResponse, MuscleTargets } from '@lifting-logbook/types';
import { MUSCLE_GROUPS } from '@lifting-logbook/types/values';
import CatalogTagPicker from './CatalogTagPicker';
import LiftModificationsEditor from './LiftModificationsEditor';
import ProgressionFields from './ProgressionFields';
import styles from './LiftEditor.module.css';

interface Props {
  /** The active program, whose own maxes the modifications section edits (#1153). */
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  /** The muscle lists aren't taken from here; `muscles` is their one source (#1017). */
  initialMetadata: Omit<LiftMetadataResponse, 'muscleGroups' | 'secondaryMuscleGroups'>;
  /** The lift's effective muscles, resolved from the row the form is filled from (#1017). */
  muscles: ResolvedMuscleTargets;
  /** The built-in defaults for the lift's name, or null when it has none. */
  defaultMuscles: MuscleTargets | null;
  /**
   * The lift's other names with a how-to link stored (#2293). A changed link is cleared from them,
   * so the one saved here shows whichever name a workout uses.
   */
  otherLinks: readonly string[];
  /**
   * The workout, when the lifter came from its Change link (#2293): the cursor starts in the video
   * field, and Save goes back there rather than to Manage Lifts.
   */
  workoutHref?: string;
}

const NO_MUSCLES: MuscleTargets = { primary: [], secondary: [] };

/** Equal as sets of muscles, ignoring case and order, as the resolver reads them. */
function sameMuscles(a: readonly string[], b: readonly string[]): boolean {
  const key = (list: readonly string[]) =>
    [...new Set(list.map((m) => canonicalMuscleGroup(m).toLowerCase()).filter(Boolean))].sort().join('|');
  return key(a) === key(b);
}

/** The save error's id, which the refused link field names in its description (#2565). */
const ERROR_ID = 'lift-editor-error';

/**
 * The how-to link to save (#2293): `https://` goes in front of one typed with no scheme, as
 * "www.instagram.com/p/x". One with a scheme goes as typed, for the API to accept or refuse.
 */
function demoUrlToSave(typed: string): string | null {
  const url = typed.trim();
  if (url === '') return null;
  return /^[a-z][a-z\d+.-]*:/i.test(url) ? url : `https://${url}`;
}

export default function LiftEditor({
  program,
  macrocycleNum,
  workoutNum,
  initialMetadata,
  muscles,
  defaultMuscles,
  otherLinks,
  workoutHref,
}: Props) {
  const router = useRouter();
  const defaults = defaultMuscles ?? NO_MUSCLES;
  const [primary, setPrimary] = useState<string[]>([...muscles.primary]);
  const [secondary, setSecondary] = useState<string[]>([...muscles.secondary]);
  const [substitutions, setSubstitutions] = useState<string[]>(initialMetadata.substitutions);
  const [foundational, setFoundational] = useState(initialMetadata.foundational);
  const [progression, setProgression] = useState(() =>
    progressionDraft({
      type: initialMetadata.progression,
      increment: initialMetadata.progressionIncrement,
      repsLow: initialMetadata.repsLow,
      repsHigh: initialMetadata.repsHigh,
    }),
  );
  // The lifter's own how-to video link (#2293); blank saves as none.
  const [demoUrl, setDemoUrl] = useState(initialMetadata.demoUrl ?? '');
  const demoUrlInput = useRef<HTMLInputElement>(null);
  const toVideoLink = workoutHref !== undefined;
  useEffect(() => {
    if (!toVideoLink) return;
    demoUrlInput.current?.focus({ preventScroll: true });
    // Centered, so the sticky header doesn't cover the field and its hint shows.
    demoUrlInput.current?.scrollIntoView?.({ block: 'center' });
  }, [toVideoLink]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The API refused the save over the link the lifter typed, so the field is marked with the alert's
  // reason until the link changes (#2565).
  const [linkRefused, setLinkRefused] = useState(false);
  // Save Changes is disabled while it saves, so it loses focus. After a failed save, give focus
  // back to it, unless the lifter has moved on to something else meanwhile (#2508). A refused link
  // takes focus to its field instead, which then reads out why (#2565).
  const saveButton = useRef<HTMLButtonElement>(null);
  const refocusSave = useRef(false);
  useEffect(() => {
    if (saving || !refocusSave.current) return;
    refocusSave.current = false;
    const focused = document.activeElement;
    if (focused === null || focused === document.body) (linkRefused ? demoUrlInput : saveButton).current?.focus();
  }, [saving, linkRefused]);

  // Both lists empty is how a row says "use the defaults", so lists equal to the defaults are
  // saved that way: the lift then follows any later change to them (ADR-036).
  const bothEmpty = primary.length === 0 && secondary.length === 0;
  const usesDefaults =
    bothEmpty || (sameMuscles(primary, defaults.primary) && sameMuscles(secondary, defaults.secondary));
  const inPrimary = new Set(primary.map((m) => m.toLowerCase()));
  const inSecondary = new Set(secondary.map((m) => m.toLowerCase()));
  let source: string;
  if (!usesDefaults) source = 'Your own.';
  else if (!defaultMuscles) source = 'None set. This lift’s sets aren’t counted toward any muscle.';
  else if (bothEmpty) source = 'Built-in defaults, which apply when both lists are empty.';
  else source = 'Built-in defaults.';

  async function handleSave() {
    const parsed = parseProgressionDraft(progression, { incrementWithoutType: true });
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    const link = demoUrlToSave(demoUrl);
    const linkChanged = link !== (initialMetadata.demoUrl ?? null);
    setSaving(true);
    setError(null);
    setLinkRefused(false);
    try {
      await patchLiftMetadata(initialMetadata.lift, {
        muscleGroups: usesDefaults ? [] : primary,
        secondaryMuscleGroups: usesDefaults ? [] : secondary,
        substitutions,
        foundational,
        progression: parsed.values.type,
        progressionIncrement: parsed.values.increment,
        repsLow: parsed.values.repsLow,
        repsHigh: parsed.values.repsHigh,
        demoUrl: link,
      });
      // After the lift's own save, so a refused one loses no stored link. A failure here shows the
      // error, and saving again repeats both steps.
      if (linkChanged) {
        await Promise.all(otherLinks.map((lift) => patchLiftMetadata(lift, { demoUrl: null })));
      }
      router.refresh();
      router.push(
        savedLiftHref(
          workoutHref ?? `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts`,
          initialMetadata.lift,
        ),
      );
    } catch (err) {
      logClientError('patchLiftMetadata', err, { lift: initialMetadata.lift });
      refocusSave.current = true;
      // A 400 says what to fix, such as a how-to link that isn't https (#2293).
      const refused = err instanceof ApiClientError && err.status === 400;
      setError(refused ? err.message : 'Failed to save. Please try again.');
      // The link is the one field the lifter types freely that the page doesn't check, so a 400 to
      // a save that changed it is taken as about the link.
      setLinkRefused(refused && linkChanged && link !== null);
    } finally {
      setSaving(false);
    }
  }

  function handleReset() {
    setPrimary([...defaults.primary]);
    setSecondary([...defaults.secondary]);
    setSubstitutions([]);
    setFoundational(false);
    setProgression(EMPTY_PROGRESSION_DRAFT);
    setDemoUrl('');
    setLinkRefused(false);
  }

  return (
    <div className={styles.container}>
      <div className={styles.field}>
        <span className={styles.label}>Lift</span>
        <p className={styles.readOnly}>{initialMetadata.lift}</p>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="primaryMuscles">
          Primary Muscles
        </label>
        <CatalogTagPicker
          id="primaryMuscles"
          value={primary}
          onChange={setPrimary}
          options={MUSCLE_GROUPS.filter((m) => !inSecondary.has(m.toLowerCase()))}
          placeholder="Search muscles…"
          noMatchText="No muscle matches"
          disabled={saving}
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="secondaryMuscles">
          Secondary Muscles (count ½)
        </label>
        <CatalogTagPicker
          id="secondaryMuscles"
          value={secondary}
          onChange={setSecondary}
          options={MUSCLE_GROUPS.filter((m) => !inPrimary.has(m.toLowerCase()))}
          placeholder="Search muscles…"
          noMatchText="No muscle matches"
          disabled={saving}
        />
      </div>
      <p className={styles.hint} aria-live="polite">
        Source: {source}
      </p>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="substitutions">
          Substitutions
        </label>
        <CatalogTagPicker
          id="substitutions"
          value={substitutions}
          onChange={setSubstitutions}
          disabled={saving}
        />
      </div>
      <p className={styles.hint}>
        Used when your saved equipment can&apos;t do this lift: workouts with nothing logged yet plan
        the first one here that you can do, in every program.
      </p>

      <div className={styles.checkboxField}>
        <input
          id="foundational"
          type="checkbox"
          checked={foundational}
          onChange={(e) => setFoundational(e.target.checked)}
          disabled={saving}
        />
        <label className={styles.label} htmlFor="foundational">
          Foundational lift
        </label>
      </div>

      <ProgressionFields
        idPrefix="lift-progression"
        label="Progression"
        unsetLabel="Use my default progression"
        value={progression}
        onChange={setProgression}
        disabled={saving}
        incrementWithoutType
        classNames={{ field: styles.field, label: styles.label, input: styles.input }}
      />
      <p className={styles.hint}>
        How this lift&apos;s training max moves. A program row that sets its own progression still
        wins inside that program; every built-in program does. The increment applies outside a
        program, even when the lift follows your default.
      </p>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="demoUrl">
          Your how-to video link (optional)
        </label>
        <input
          ref={demoUrlInput}
          id="demoUrl"
          className={styles.input}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://"
          value={demoUrl}
          onChange={(e) => {
            setDemoUrl(e.target.value);
            setLinkRefused(false);
          }}
          aria-invalid={linkRefused || undefined}
          aria-describedby={linkRefused ? `${ERROR_ID} demoUrl-hint` : 'demoUrl-hint'}
          disabled={saving}
        />
      </div>
      <p id="demoUrl-hint" className={styles.hint}>
        Shown as this lift&apos;s How to link in your workouts, in place of the app&apos;s own
        video or YouTube search. It opens in a new tab and must use https://. Leave it blank to go
        back to the app&apos;s own.
      </p>

      {error && (
        <p id={ERROR_ID} className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.actions}>
        <button
          ref={saveButton}
          type="button"
          className={styles.btnPrimary}
          onClick={() => void handleSave()}
          disabled={saving}
        >
          {saving ? 'Saving…' : 'Save Changes'}
        </button>
        <button
          type="button"
          className={styles.btnSecondary}
          onClick={handleReset}
          disabled={saving}
        >
          Reset
        </button>
      </div>

      {/* Each modification saves on its own, apart from Save Changes above. */}
      <LiftModificationsEditor program={program} lift={initialMetadata.lift} />
    </div>
  );
}
