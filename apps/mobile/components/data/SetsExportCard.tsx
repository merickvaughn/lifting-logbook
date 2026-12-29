import type { LiftRecordExportPartsResponse, LiftRecordExportQuery, MacrocycleSummaryResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import {
  macrocycleLabel,
  programHasMacrocycles,
  setsExportQuery,
  setsFindFailure,
} from '@lifting-logbook/view-models/dataExport';
import { userPrograms, type UserProgram } from '@lifting-logbook/view-models/userPrograms';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../Button';
import { Card } from '../Card';
import { ChoiceSheet } from '../ChoiceSheet';
import { TextField } from '../TextField';
import { SetsPartsList } from './SetsPartsList';
import { Body, Heading, Message } from './text';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A typed date's problem, or null: empty is "any day", else it must be a real `YYYY-MM-DD` day. */
export function dateError(value: string): string | null {
  if (value === '') return null;
  if (!DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    return 'Enter a date as YYYY-MM-DD, such as 2026-01-31.';
  }
  return null;
}

/**
 * The lifter's programs for the filter, read as the web's Settings > Data reads them: any read
 * that fails leaves the rest, so the filter still offers all programs and non-cycle workouts.
 */
function usePrograms(): UserProgram[] {
  const client = useApiClient();
  const [programs, setPrograms] = useState<UserProgram[]>([]);
  useEffect(() => {
    let current = true;
    const optional = <T,>(read: Promise<T>, none: T, what: string): Promise<T> =>
      read.catch((e: unknown) => {
        console.warn(`[data] ${what} failed; the sets filter offers the rest`, e);
        return none;
      });
    void Promise.all([
      optional(client.fetchUserSettings().then((s) => s.activeProgram ?? null), null, 'fetchUserSettings'),
      optional(client.fetchCustomPrograms(), null, 'fetchCustomPrograms'),
      optional(client.fetchRecordedPrograms(), [] as string[], 'fetchRecordedPrograms'),
    ]).then(([active, custom, recorded]) => {
      // Unread custom programs pass as null, so their recorded ids aren't listed as deleted (#1465).
      if (current) setPrograms(userPrograms(custom, active, recorded));
    });
    return () => {
      current = false;
    };
  }, [client]);
  return programs;
}

/** Download sets (#1308, #3233): a CSV of the sets a filter takes, one download per part. */
/**
 * Digits and a hyphen for a typed date. Android has no `numbers-and-punctuation` keyboard and
 * falls back to letters, so it gets the phone pad, which has both.
 */
const dateKeyboard = () => (Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'phone-pad');

export function SetsExportCard() {
  const client = useApiClient();
  const programs = usePrograms();
  const [program, setProgram] = useState('');
  const [macrocycle, setMacrocycle] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [macrocycles, setMacrocycles] = useState<MacrocycleSummaryResponse[]>([]);
  const [listing, setListing] = useState<{
    find: number;
    filter: LiftRecordExportQuery;
    parts: LiftRecordExportPartsResponse;
  } | null>(null);
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDateErrors, setShowDateErrors] = useState(false);

  const hasMacrocycles = programHasMacrocycles(program);

  useEffect(() => {
    setMacrocycles([]);
    if (!hasMacrocycles) return;
    let current = true;
    client.fetchMacrocycles(program).then(
      (list) => current && setMacrocycles(list),
      (err: unknown) => {
        if (!current) return;
        console.warn('[data] fetchMacrocycles failed', { program }, err);
        setError('Couldn’t load this program’s macrocycles. You can still download all of its sets.');
      },
    );
    return () => {
      current = false;
    };
  }, [client, program, hasMacrocycles]);

  // A listing describes the filter it was made for, so a filter change drops it, along with the
  // answer to any listing still on its way.
  const latestFind = useRef(0);
  function change(set: (value: string) => void) {
    return (value: string) => {
      set(value);
      latestFind.current += 1;
      setListing(null);
      setFinding(false);
      setError(null);
    };
  }

  // Worked out once, so the inline errors and the check on Find can't disagree; shown after a Find.
  const fromProblem = dateError(from);
  const toProblem = dateError(to) ?? (from && to && !fromProblem && from > to ? 'To must be on or after From.' : null);
  const fromError = showDateErrors ? fromProblem : null;
  const toError = showDateErrors ? toProblem : null;

  async function handleFind() {
    if (fromProblem || toProblem) {
      setShowDateErrors(true);
      return;
    }
    setShowDateErrors(false);
    const filter = setsExportQuery({ program, macrocycle, from, to });
    const find = (latestFind.current += 1);
    setError(null);
    setFinding(true);
    try {
      const parts = await client.fetchLiftRecordExportParts(filter);
      if (find === latestFind.current) setListing({ find, filter, parts });
    } catch (err) {
      if (find !== latestFind.current) return;
      console.warn('[data] fetchLiftRecordExportParts failed', err);
      setError(setsFindFailure(err));
    } finally {
      if (find === latestFind.current) setFinding(false);
    }
  }

  const programOptions = [
    { value: '', label: 'All programs' },
    ...programs.map((p) => ({ value: p.id, label: p.name })),
    { value: NON_CYCLE_PROGRAM, label: 'Non-cycle workouts' },
  ];
  const macrocycleOptions = [
    { value: '', label: 'All macrocycles' },
    ...macrocycles.map((m) => ({ value: m.id, label: macrocycleLabel(m) })),
  ];

  return (
    <Card testID="sets-export">
      <Heading>Download sets</Heading>
      <Body>
        A CSV of the sets you choose, which you can upload again on the Import page. Training maxes
        and setup aren’t included.
      </Body>
      <ChoiceSheet
        label="Program"
        options={programOptions}
        value={program}
        onChange={(value) => {
          change(setProgram)(value);
          setMacrocycle('');
        }}
      />
      {hasMacrocycles ? (
        <ChoiceSheet label="Macrocycle" options={macrocycleOptions} value={macrocycle} onChange={change(setMacrocycle)} />
      ) : null}
      <View style={{ gap: 12 }}>
        <TextField
          label="From (YYYY-MM-DD, optional)"
          value={from}
          onChangeText={change(setFrom)}
          placeholder="Any day"
          keyboardType={dateKeyboard()}
          autoCorrect={false}
          error={fromError}
        />
        <TextField
          label="To (YYYY-MM-DD, optional)"
          value={to}
          onChangeText={change(setTo)}
          placeholder="Any day"
          keyboardType={dateKeyboard()}
          autoCorrect={false}
          error={toError}
        />
      </View>
      <Button label={finding ? 'Finding sets…' : 'Find sets'} onPress={() => void handleFind()} disabled={finding} />
      {error ? <Message alert>{error}</Message> : null}
      {listing ? (
        <SetsPartsList
          key={listing.find}
          listing={listing.parts}
          download={(part) => client.downloadLiftRecordExport({ ...listing.filter, part, split: listing.parts.split })}
        />
      ) : null}
    </Card>
  );
}
