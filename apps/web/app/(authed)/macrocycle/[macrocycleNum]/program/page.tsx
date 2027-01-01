import Link from 'next/link';
import { expandComplexSlots, withMacrocycleLength } from '@lifting-logbook/core';
import { notFound, redirect } from 'next/navigation';
import { fetchCustomPrograms, fetchProgramSpec } from '@/lib/api';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import { catalogProgramFor, liftDisplayName } from '@lifting-logbook/view-models';
import { getActiveProgram } from '@/lib/active-program';
import { programEditorLink } from '@/lib/program-editor-link';
import { isCustomProgramId } from '@/lib/user-programs';
import GlossaryLink from '@/components/GlossaryLink';
import EquipmentNote, { EquipmentSwapsProvider } from '@/components/equipment/EquipmentSwaps';
import ProgramVolume from '@/components/ProgramVolume';
import { loadComplexes } from '@/lib/loadWorkoutPlan';
import { NO_SAVED_LIST, loadEquipmentMarker } from '@/lib/loadEquipmentMarker';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import { deriveProgramSummary, WEEK_TYPE_LABELS } from '@/lib/programPlan';
import styles from './program.module.css';
import LiftRecordsImportForm from './LiftRecordsImportForm';
import FocusWorkLink from './FocusWorkLink';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string }> }): Promise<Metadata> {
  return { title: pageTitle('Program', `Macrocycle ${titleNumber((await params).macrocycleNum)}`) };
}

/**
 * The program's name for the heading, never a raw id (#976): the catalog's name for a built-in, the
 * lifter's name for a custom program. When the custom programs can't be read, the heading says
 * "Custom program"; an id that is neither is shown as it is.
 */
async function loadProgramName(program: string): Promise<string> {
  const builtIn = catalogProgramFor(program);
  if (builtIn) return builtIn.name;
  if (!isCustomProgramId(program)) return program;
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/program/page.test.tsx
  const custom = await fetchCustomPrograms().catch((err: unknown) => {
    console.error('[MacrocycleProgramPage] custom programs fetch failed, the heading says Custom program', err);
    return [];
  });
  return custom.find((p) => p.id === program)?.name ?? 'Custom program';
}

export default async function MacrocycleProgramPage({
  params,
}: {
  params: Promise<{ macrocycleNum: string }>;
}) {
  const { macrocycleNum: macrocycleNumParam } = await params;
  const requestedMacrocycleNum = Number.parseInt(macrocycleNumParam, 10);
  if (Number.isNaN(requestedMacrocycleNum) || requestedMacrocycleNum < 1) notFound();
  const program = await getActiveProgram();

  const [dashboard, specs, volumeInputs, equipmentMark, programName] = await Promise.all([
    readMacrocycleDashboard(program),
    fetchProgramSpec(program),
    loadVolumeResolvers('MacrocycleProgramPage'),
    loadEquipmentMarker('MacrocycleProgramPage'),
    loadProgramName(program),
  ]);
  const editLink = programEditorLink(program);

  if (!dashboard || dashboard.macrocycleNum !== requestedMacrocycleNum) {
    redirect(`/macrocycle/${dashboard?.macrocycleNum ?? 1}/program`);
  }

  // A row planning a complex is listed by the complex's name (#1495).
  const complexes = await loadComplexes(specs, 'MacrocycleProgramPage');
  // The duration is this macrocycle's, with any length chosen for it (#2675).
  const { durationWeeks, frequency, exercises, warmUpSets, workingSets } =
    deriveProgramSummary(withMacrocycleLength(specs, dashboard.lengthWeeks), program, complexes);

  return (
    <section className={styles.container}>
      <div className={styles.backRow}>
        <Link href={`/macrocycle/${dashboard.macrocycleNum}`}>← Back to macrocycle</Link>
      </div>

      <div className={styles.header}>
        <h1 className={styles.heading}>{programName}</h1>
        {/* Opens the Programs page's editor on this program (#976). */}
        <Link href={editLink.href} className={styles.editLink}>
          {editLink.label}
        </Link>
      </div>

      <dl className={styles.dataList}>
        <div className={styles.dataRow}>
          <dt>Duration</dt>
          <dd>{durationWeeks} weeks</dd>
        </div>
        <div className={styles.dataRow}>
          <dt>Frequency</dt>
          <dd>{frequency}× / week</dd>
        </div>
        <div className={styles.dataRow}>
          <dt>Current week type</dt>
          <dd className={styles[`weekType_${dashboard.currentWeekType}`]}>
            {WEEK_TYPE_LABELS[dashboard.currentWeekType]}
          </dd>
        </div>
        <div className={styles.dataRow}>
          <dt>Sets structure</dt>
          <dd>
            {warmUpSets > 0 ? `${warmUpSets} warm-up + ` : ''}
            {workingSets} working
          </dd>
        </div>
      </dl>

      <h2 className={styles.sectionLabel}>
        Lifts <GlossaryLink id="lift" />
      </h2>
      {/* Not after a failed read: a list may be saved (#2534). */}
      {equipmentMark === NO_SAVED_LIST && (
        <p className={styles.focusNote}>
          Save the equipment you have, and this list marks the lifts you can’t do.{' '}
          <Link href="/settings/equipment">Set your equipment</Link>
        </p>
      )}
      <EquipmentSwapsProvider>
        <ul className={styles.exerciseList}>
          {exercises.map(({ lift, name }) => {
            // What it needs that the lifter lacks, and a swap for it (#2288).
            const mark = equipmentMark(lift);
            return (
              <li key={lift} className={styles.exerciseItem}>
                {name}
                {mark && <EquipmentNote slot={lift} mark={mark} name={name} />}
              </li>
            );
          })}
        </ul>
      </EquipmentSwapsProvider>

      <h2 className={styles.sectionLabel}>Sets per week</h2>
      {/* A complex's round is a set of each of its lifts (#1818, #2082); one that didn't load goes by
          its name, so "No muscle assigned" lists it as Lifts does. */}
      <ProgramVolume
        specs={expandComplexSlots(
          specs.map(({ week, lift, sets }) => ({ week, lift, sets })),
          (id) => complexes.find((c) => c.id === id)?.components.map((c) => c.lift),
        ).map((slot) => ({ ...slot, lift: liftDisplayName(slot.lift, complexes) }))}
        inputs={volumeInputs}
      />

      <h2 className={styles.sectionLabel}>Focus work</h2>
      <p className={styles.focusNote}>
        Extra accessory work for one muscle area or strength quality, layered onto every workout for a
        month, a quarter or a whole macrocycle. <FocusWorkLink />
      </p>

      <LiftRecordsImportForm program={program} />
    </section>
  );
}
