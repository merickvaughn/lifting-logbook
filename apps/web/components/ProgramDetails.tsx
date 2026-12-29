import { PURPOSE_COLORS, type Program } from '@lifting-logbook/view-models/programBrowse';
import { builtInProgramSpecs } from '@lifting-logbook/view-models/volume';
import ProgramVolume from '@/components/ProgramVolume';
import type { VolumeResolverInputs } from '@/lib/volumeResolvers';
import styles from './ProgramDetails.module.css';

type Props = {
  program: Program;
  /** The level of the detail's own headings, one below the heading that names the program. */
  headingLevel: 'h3' | 'h4' | 'h5';
  /** The lifter's muscle settings and custom lifts, for the weekly set counts (#1018). */
  volumeInputs?: VolumeResolverInputs;
};

/**
 * What a program is: its description, purposes, length, progression, deloads, lifts, weekly
 * sets and a sample week. Shown on the Programs page and in the next-macrocycle form (#2317).
 */
export default function ProgramDetails({ program: p, headingLevel, volumeInputs }: Props) {
  const SectionHeading = headingLevel;
  const specs = builtInProgramSpecs(p.id);
  return (
    <>
      <p className={styles.programDescription}>{p.description}</p>
      <div className={styles.purposeTags}>
        {p.purposes.map((tag) => (
          <span
            key={tag}
            className={styles.purposeTag}
            style={{ backgroundColor: PURPOSE_COLORS[tag] }}
          >
            {tag}
          </span>
        ))}
      </div>
      <div className={styles.metaGrid}>
        <div className={styles.metaCell}>
          <div className={styles.metaCellLabel}>Duration</div>
          <div className={styles.metaCellValue}>{p.weeks}w</div>
        </div>
        <div className={styles.metaCell}>
          <div className={styles.metaCellLabel}>Frequency</div>
          <div className={styles.metaCellValue}>{p.daysPerWeek}×/week</div>
        </div>
      </div>
      <SectionHeading className={styles.sectionLabel}>Progression</SectionHeading>
      <p className={styles.infoText}>{p.progression}</p>
      <SectionHeading className={styles.sectionLabel}>Deload Strategy</SectionHeading>
      <p className={styles.infoText}>{p.deloads}</p>
      <SectionHeading className={styles.sectionLabel}>Core Lifts</SectionHeading>
      <div className={styles.liftChips}>
        {p.lifts.map((l) => <span key={l} className={styles.liftChip}>{l}</span>)}
      </div>
      {specs && (
        <>
          <SectionHeading className={styles.sectionLabel}>Sets per week</SectionHeading>
          <ProgramVolume specs={specs} inputs={volumeInputs} />
        </>
      )}
      <SectionHeading className={styles.sectionLabel}>Sample Schedule</SectionHeading>
      <div className={styles.scheduleList}>
        {p.schedule.map((day) => (
          <div key={day.day} className={styles.scheduleDay}>
            <span className={styles.scheduleDayName}>{day.day}:</span>
            {day.lifts.join(' · ')}
          </div>
        ))}
      </div>
    </>
  );
}
