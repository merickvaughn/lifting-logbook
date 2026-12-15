import type { Metadata } from 'next';
import Link from 'next/link';
import { PHYSIQUE_CHECK_IDS } from '@lifting-logbook/types/values';
import type { PhysiqueCheckResponse, PhysiqueResponse } from '@lifting-logbook/types';
import { physiqueView, PHYSIQUE_CHECK_LABELS } from '@lifting-logbook/view-models/physique';
import { fetchPhysique } from '@/lib/api';
import { getPreferredLengthUnit } from '@/lib/preferences';
import { getUserToday } from '@/lib/userToday';
import FindingList from './FindingList';
import PhysiqueBodyMap from './PhysiqueBodyMap';
import styles from './physique.module.css';

export const metadata: Metadata = { title: 'Physique — Lifting Logbook' };

/** Where each missing measurement is recorded, and where each missing setting is changed. */
const RECORD_HREF = '/history?tab=measurements';
const SETTINGS_HREF = '/settings/physique';

function checkState(check: PhysiqueCheckResponse<unknown>): string {
  if (check.status === 'off') return 'Off in Physique settings';
  if (check.status === 'unavailable') return `Unavailable: ${check.unavailableReason ?? 'not available with your settings'}`;
  const n = check.findings.length;
  // A check that is on but lacks an input says so, so "On, no findings" never sits beside a What's
  // missing entry for the same check (#2276 usability re-run). It may still have compared the areas
  // it had, so the line can't say it is only waiting (#2385 re-review 31).
  if (n === 0 && check.missing.length > 0) return 'On, no findings in what it could compare; What’s missing lists what else it needs';
  return n === 0 ? 'On, no findings' : `On, ${n} finding${n === 1 ? '' : 's'}`;
}

/**
 * The physique explorer (#2276, proposal docs/proposals/2026-12-13-physique-explorer.md section 6):
 * the body map, the ranked findings with a focus block for each, every area's newest figures, and
 * what each check still needs. One read of `GET /physique` for the lifter's calendar day, formatted
 * by the shared view-model; nothing here writes.
 */
export default async function PhysiquePage() {
  const [today, unit] = await Promise.all([getUserToday(), getPreferredLengthUnit()]);
  let res: PhysiqueResponse | null = null;
  try {
    // api-client sends `cache: 'no-store'`: findings follow every new measurement and setting.
    res = await fetchPhysique(today);
  } catch (err) {
    // Health data never reaches the log: the error only, which the API client builds from a
    // status and message, not from the body sent.
    // fallback-covered-by: apps/web/app/(authed)/physique/page.test.tsx
    console.error('[PhysiquePage] physique fetch failed', err instanceof Error ? err.message : 'unknown error');
  }

  const intro = (
    <>
      <h1 className={styles.title}>Physique</h1>
      <p className={styles.intro}>
        Compares your body measurements side by side, against your frame, between areas and over time, and
        suggests a focus block for an area that lags. <Link href={RECORD_HREF}>Record measurements</Link> ·{' '}
        <Link href={SETTINGS_HREF}>Physique settings</Link>
      </p>
    </>
  );

  if (res === null) {
    return (
      <main className={styles.container}>
        {intro}
        <p role="status" className={styles.notice}>
          We couldn’t load your physique findings just now. Refresh the page in a moment to try again.
        </p>
      </main>
    );
  }

  const view = physiqueView(res, unit);
  const checks = res.checks;
  return (
    <main className={styles.container}>
      {intro}

      <section aria-labelledby="map-heading" className={styles.section}>
        <h2 id="map-heading" className={styles.heading}>
          Body map
        </h2>
        <PhysiqueBodyMap regions={view.regions} findings={view.findings} />
      </section>

      <section aria-labelledby="findings-heading" className={styles.section}>
        <h2 id="findings-heading" className={styles.heading}>
          Findings
        </h2>
        {view.findings.length === 0 ?
          <p className={styles.muted}>
            No findings: nothing the checks could compare is past your thresholds.
            {view.missing.length > 0 && ` Some checks need ${missingWhat(view.missing)} first; see What’s missing below.`}
          </p>
        : <FindingList findings={view.findings} />}
        {view.notes.map((note) => (
          <p key={note} className={styles.note}>
            {note}
          </p>
        ))}
        <h3 className={styles.subheading}>Checks</h3>
        <dl className={styles.checks}>
          {PHYSIQUE_CHECK_IDS.map((id) => (
            <div key={id} className={styles.checkRow}>
              <dt>{PHYSIQUE_CHECK_LABELS[id]}</dt>
              <dd>{checkState(checks[id])}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="areas-heading" className={styles.section}>
        <h2 id="areas-heading" className={styles.heading}>
          All areas
        </h2>
        {/* Keyboard users scroll it too (WCAG 2.1.1); the page itself stays within a phone (1.4.10). */}
        <div className={styles.tableScroll} tabIndex={0} role="region" aria-labelledby="areas-heading">
          <table className={styles.table}>
            <caption className={styles.srOnly}>Every area’s newest figures, each with its date</caption>
            <thead>
              <tr>
                <th scope="col">Area</th>
                <th scope="col">Newest</th>
                <th scope="col">Left</th>
                <th scope="col">Right</th>
                <th scope="col">Against frame</th>
                <th scope="col">Ratios</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.kind}>
                  <th scope="row">{row.label}</th>
                  <Cell value={row.newest} />
                  <Cell value={row.left} />
                  <Cell value={row.right} />
                  <Cell value={row.frame} />
                  <td>{row.ratios.length === 0 ? <None /> : row.ratios.map((r) => <div key={r}>{r}</div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="missing-heading" className={styles.section}>
        <h2 id="missing-heading" className={styles.heading}>
          What’s missing
        </h2>
        {view.missing.length === 0 ?
          <p className={styles.muted}>Nothing: every check that is on has the measurements it needs.</p>
        : <ul className={styles.missing}>
            {view.missing.map((m) => (
              <li key={`${m.kind}|${m.side}|${m.reason}`}>
                <Link href={m.isSetting ? SETTINGS_HREF : RECORD_HREF}>{m.label}</Link>: {m.reasonText}. Turns on:{' '}
                {m.checks.map((c) => PHYSIQUE_CHECK_LABELS[c]).join(', ')}.
              </li>
            ))}
          </ul>
        }
      </section>
    </main>
  );
}

/** What the missing items are, so the lifter is told to measure only when a measurement is missing. */
function missingWhat(missing: readonly { isSetting: boolean }[]): string {
  const settings = missing.some((m) => m.isSetting);
  const measurements = missing.some((m) => !m.isSetting);
  if (settings && measurements) return 'a measurement or a setting';
  return settings ? 'a setting changed' : 'more measurements';
}

function None() {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className={styles.srOnly}>none</span>
    </>
  );
}

function Cell({ value }: { value: string | null }) {
  return <td>{value ?? <None />}</td>;
}
