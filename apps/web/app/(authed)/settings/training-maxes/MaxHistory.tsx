'use client';

import { useState, useMemo } from 'react';
import { formatWeight, storedIdListing } from '@lifting-logbook/core';
import type { TrainingMaxHistoryEntryResponse, WeightUnit } from '@lifting-logbook/types';
import {
  filterMaxHistory,
  MAX_HISTORY_EMPTY,
  MAX_HISTORY_FILTERS,
  maxHistoryByMonth,
  maxHistoryLifts,
  maxHistoryMarkError,
  maxHistorySource,
  type MaxHistoryFilter as Filter,
} from '@lifting-logbook/view-models/trainingMaxes';
import buttons from '@/components/button.module.css';
import { logClientError } from '@/lib/log-client-error';
import { toggleHistoryPR, toggleHistoryGoalMet } from './actions';

type View = 'timeline' | 'list';

export default function MaxHistory({
  initialEntries,
  program,
  unit,
}: {
  initialEntries: TrainingMaxHistoryEntryResponse[];
  program: string;
  unit: WeightUnit;
}) {
  const [entries, setEntries] = useState(initialEntries);
  const [view, setView] = useState<View>('list');
  const [filters, setFilters] = useState<Set<Filter>>(new Set());
  const [liftFilter, setLiftFilter] = useState<string>('');
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const listing = useMemo(() => storedIdListing(entries.map((e) => e.lift)), [entries]);
  const lifts = useMemo(() => maxHistoryLifts(entries, listing), [entries, listing]);

  const visible = useMemo(
    () => filterMaxHistory(entries, filters, liftFilter, listing),
    [entries, filters, liftFilter, listing],
  );

  function toggleFilter(f: Filter) {
    setFilters((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  }

  async function handleTogglePR(entry: TrainingMaxHistoryEntryResponse) {
    setError(null);
    setPending((p) => new Set(p).add(entry.id));
    try {
      const updated = await toggleHistoryPR(program, entry.id, !entry.isPR);
      setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    } catch (err) {
      // A failed mark used to leave the button unchanged with no word of why (#1889).
      logClientError('toggleHistoryPR', err, { entryId: entry.id });
      setError(maxHistoryMarkError(entry, listing(entry.lift), 'pr'));
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(entry.id);
        return next;
      });
    }
  }

  async function handleToggleGoalMet(entry: TrainingMaxHistoryEntryResponse) {
    setError(null);
    setPending((p) => new Set(p).add(entry.id));
    try {
      const updated = await toggleHistoryGoalMet(program, entry.id, !entry.goalMet);
      setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    } catch (err) {
      logClientError('toggleHistoryGoalMet', err, { entryId: entry.id });
      setError(maxHistoryMarkError(entry, listing(entry.lift), 'goalMet'));
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(entry.id);
        return next;
      });
    }
  }

  if (entries.length === 0) {
    return (
      <section style={{ marginTop: '2rem' }}>
        <h2>Training Max History</h2>
        <p style={{ color: 'var(--color-text-muted, #888)' }}>{MAX_HISTORY_EMPTY}</p>
      </section>
    );
  }

  return (
    <section style={{ marginTop: '2rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h2 style={{ margin: 0 }}>Training Max History</h2>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            className={buttons.button}
            onClick={() => setView('list')}
            aria-pressed={view === 'list'}
          >
            List
          </button>
          <button
            className={buttons.button}
            onClick={() => setView('timeline')}
            aria-pressed={view === 'timeline'}
          >
            Timeline
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <button
          className={buttons.button}
          onClick={() => setFilters(new Set())}
          aria-pressed={filters.size === 0}
        >
          All
        </button>
        {MAX_HISTORY_FILTERS.map(({ filter: f, label }) => (
          <button
            key={f}
            className={buttons.button}
            onClick={() => toggleFilter(f)}
            aria-pressed={filters.has(f)}
          >
            {label}
          </button>
        ))}
        <select
          value={liftFilter}
          onChange={(e) => setLiftFilter(e.target.value)}
          aria-label="Filter by lift"
        >
          <option value="">All Lifts</option>
          {lifts.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </div>

      {error && <p role="alert">{error}</p>}

      {visible.length === 0 ? (
        <p style={{ color: 'var(--color-text-muted, #888)' }}>No entries match the selected filters.</p>
      ) : (
        // On a phone the table, with each date on one line, is wider than the screen: it
        // scrolls inside this box rather than sliding the whole page sideways (#1888, #1889).
        // Focusable and named, so a keyboard can scroll it too.
        <div role="region" aria-label="Training max history entries" tabIndex={0} style={{ overflowX: 'auto' }}>
          {view === 'list' ? (
            <ListView
              entries={visible}
              listing={listing}
              pending={pending}
              onTogglePR={handleTogglePR}
              onToggleGoalMet={handleToggleGoalMet}
              unit={unit}
            />
          ) : (
            <TimelineView
              entries={visible}
              listing={listing}
              pending={pending}
              onTogglePR={handleTogglePR}
              onToggleGoalMet={handleToggleGoalMet}
              unit={unit}
            />
          )}
        </div>
      )}
    </section>
  );
}

type EntryHandlers = {
  /** A lift's display name: a catalog lift stored by its id shows its catalog name (#1889). */
  listing: (lift: string) => string;
  pending: Set<string>;
  onTogglePR: (e: TrainingMaxHistoryEntryResponse) => void;
  onToggleGoalMet: (e: TrainingMaxHistoryEntryResponse) => void;
  unit: WeightUnit;
};

function ListView({
  entries,
  ...handlers
}: { entries: TrainingMaxHistoryEntryResponse[] } & EntryHandlers) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr>
          <th style={{ textAlign: 'left' }}>Date</th>
          <th style={{ textAlign: 'left' }}>Lift</th>
          <th style={{ textAlign: 'right' }}>Weight</th>
          <th style={{ textAlign: 'center' }}>Source</th>
          <th style={{ textAlign: 'center' }}>PR</th>
          <th style={{ textAlign: 'center' }}>Goal Met</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <EntryRow key={e.id} entry={e} {...handlers} />
        ))}
      </tbody>
    </table>
  );
}

function TimelineView({
  entries,
  ...handlers
}: { entries: TrainingMaxHistoryEntryResponse[] } & EntryHandlers) {
  const byMonth = useMemo(() => maxHistoryByMonth(entries), [entries]);

  return (
    <div>
      {byMonth.map(([month, monthEntries]) => (
        <div key={month} style={{ marginBottom: '1.5rem' }}>
          <h3 style={{ marginBottom: '0.5rem' }}>{month}</h3>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {monthEntries.map((e) => (
                <EntryRow key={e.id} entry={e} {...handlers} />
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function EntryRow({
  entry,
  listing,
  pending,
  onTogglePR,
  onToggleGoalMet,
  unit,
}: { entry: TrainingMaxHistoryEntryResponse } & EntryHandlers) {
  const busy = pending.has(entry.id);
  const lift = listing(entry.lift);
  return (
    <tr>
      {/* A date never breaks; the space after each cell keeps the columns apart at phone width (#1889). */}
      <td style={{ whiteSpace: 'nowrap', paddingRight: '0.5rem' }}>{entry.date}</td>
      <td style={{ paddingRight: '0.5rem' }}>{lift}</td>
      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', paddingRight: '0.5rem' }}>
        {formatWeight(entry.weight, entry.unit, unit)}
      </td>
      <td style={{ textAlign: 'center' }}>
        <span title={entry.source === 'test' ? 'Test week' : 'New macrocycle'}>
          {maxHistorySource(entry)}
        </span>
      </td>
      <td style={{ textAlign: 'center' }}>
        <button
          className={buttons.button}
          disabled={busy}
          onClick={() => onTogglePR(entry)}
          aria-label={`${entry.isPR ? 'Remove PR flag from' : 'Mark as PR for'} ${lift} on ${entry.date}`}
          title={entry.isPR ? 'Remove PR flag' : 'Mark as PR'}
        >
          {entry.isPR ? '🏆 PR' : '—'}
        </button>
      </td>
      <td style={{ textAlign: 'center' }}>
        <button
          className={buttons.button}
          disabled={busy}
          onClick={() => onToggleGoalMet(entry)}
          aria-label={`${entry.goalMet ? 'Unmark goal met for' : 'Mark goal met for'} ${lift} on ${entry.date}`}
          title={entry.goalMet ? 'Unmark goal met' : 'Mark goal met'}
        >
          {entry.goalMet ? '✓ Goal' : '—'}
        </button>
      </td>
    </tr>
  );
}
