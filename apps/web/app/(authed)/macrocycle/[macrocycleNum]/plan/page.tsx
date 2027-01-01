import Link from 'next/link';
import { withMacrocycleLength } from '@lifting-logbook/core';
import { notFound, redirect } from 'next/navigation';
import { fetchProgramSpec } from '@/lib/api';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import { getActiveProgram } from '@/lib/active-program';
import { getUserToday } from '@/lib/userToday';
import GlossaryLink from '@/components/GlossaryLink';
import {
  deriveProgramPhases,
  deriveProgramSummary,
  estimateCompletionDate,
  PHASE_STATUS_LABELS,
  resolveProgramPlanMeta,
  WEEK_TYPE_LABELS,
} from '@/lib/programPlan';
import { buildWorkoutDays } from '@lifting-logbook/view-models';
import styles from './plan.module.css';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string }> }): Promise<Metadata> {
  return { title: pageTitle('Macrocycle Plan', `Macrocycle ${titleNumber((await params).macrocycleNum)}`) };
}

const STATUS_ICON: Record<keyof typeof PHASE_STATUS_LABELS, string> = {
  completed: '✓',
  'in-progress': '◆',
  upcoming: '→',
};

export default async function ProgramPlanPage({
  params,
}: {
  params: Promise<{ macrocycleNum: string }>;
}) {
  const { macrocycleNum: macrocycleNumParam } = await params;
  const requestedMacrocycleNum = Number.parseInt(macrocycleNumParam, 10);
  if (Number.isNaN(requestedMacrocycleNum) || requestedMacrocycleNum < 1) notFound();
  const program = await getActiveProgram();

  const [dashboard, programSpecs, today] = await Promise.all([
    readMacrocycleDashboard(program),
    fetchProgramSpec(program),
    getUserToday(),
  ]);

  if (!dashboard || dashboard.macrocycleNum !== requestedMacrocycleNum) {
    redirect(`/macrocycle/${dashboard?.macrocycleNum ?? 1}/plan`);
  }
  // As this macrocycle runs it, with any length chosen for it (#2675).
  const specs = withMacrocycleLength(programSpecs, dashboard.lengthWeeks);

  const meta = resolveProgramPlanMeta(program, specs);
  const { durationWeeks } = deriveProgramSummary(specs, program);
  const days = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program);
  const phases = deriveProgramPhases(days, dashboard, today, meta);
  const estCompletion = estimateCompletionDate(days, dashboard);

  return (
    <section className={styles.container}>
      <div className={styles.backRow}>
        <Link href={`/macrocycle/${dashboard.macrocycleNum}`}>← Back to macrocycle</Link>
      </div>

      <h1 className={styles.heading}>Macrocycle Plan</h1>

      <dl className={styles.dataList}>
        <div className={styles.dataRow}>
          <dt>Start date</dt>
          <dd>{dashboard.macrocycleStartDate}</dd>
        </div>
        <div className={styles.dataRow}>
          <dt>Est. completion</dt>
          <dd>{estCompletion}</dd>
        </div>
        <div className={styles.dataRow}>
          <dt>Total weeks</dt>
          <dd>{durationWeeks}</dd>
        </div>
      </dl>

      <div className={styles.sectionLabelRow}>
        <h2 className={styles.sectionLabel}>
          {meta.phaseStyle === 'mesocycle' ? 'Mesocycles' : 'Weeks'}
        </h2>
        <GlossaryLink id={meta.phaseStyle === 'mesocycle' ? 'mesocycle' : 'microcycle'} />
      </div>
      <ul className={styles.phaseList}>
        {phases.map((phase) => (
          <li
            key={`${phase.name}-${phase.startWeek}`}
            className={`${styles.phaseCard} ${styles[`phase_${phase.type}`]} ${styles[`status_${phase.status}`]}`}
          >
            <div className={styles.phaseMain}>
              <span className={styles.phaseName}>{phase.name}</span>
              <span className={styles.phaseWeeks}>
                {phase.startWeek === phase.endWeek
                  ? `Week ${phase.startWeek}`
                  : `Weeks ${phase.startWeek}–${phase.endWeek}`}
              </span>
            </div>
            <div className={styles.phaseMeta}>
              <span className={`${styles.typeBadge} ${styles[`typeBadge_${phase.type}`]}`}>
                {WEEK_TYPE_LABELS[phase.type]}
              </span>
              {/* The status is visible text, so it isn't only a mark and a shade (#1868);
                  the icon is hidden so it is read once. */}
              <span className={styles.statusIcon}>
                <span aria-hidden="true">{STATUS_ICON[phase.status]}</span>{' '}
                {PHASE_STATUS_LABELS[phase.status]}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
