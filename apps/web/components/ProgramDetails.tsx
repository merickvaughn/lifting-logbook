import { leadSentence, type Program, type Purpose } from '@lifting-logbook/view-models';
import { PRESET_BASE_SPECS } from '@lifting-logbook/core';
import MoreDetail from '@/components/MoreDetail';
import ProgramVolume from '@/components/ProgramVolume';
import type { VolumeResolverInputs } from '@/lib/volumeResolvers';
import styles from './ProgramDetails.module.css';

// White badge text must reach 4.5:1 on each of these (scripts/check-theme-contrast.test.mjs).
const PURPOSE_COLORS: Record<Purpose, string> = {
  Strength: '#d63031',
  Hypertrophy: '#2471a3',
  Bodybuilding: '#8e44ad',
  Powerlifting: '#c0392b',
  Sports: '#1e8449',
  Beginner: '#1e8449',
  Intermediate: '#b45309',
};

/** A text's first sentence, with the rest one tap away, so the lifts and sets below stay near the top (#2096). */
function Explanation({ text, topic }: { text: string; topic: string }) {
  const { lead, rest } = leadSentence(text);
  return (
    <>
      <p className={styles.infoText}>{lead}</p>
      {rest && (
        <MoreDetail topic={topic}>
          <p>{rest}</p>
        </MoreDetail>
      )}
    </>
  );
}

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
      <Explanation text={p.progression} topic="progression" />
      <SectionHeading className={styles.sectionLabel}>Deload Strategy</SectionHeading>
      <Explanation text={p.deloads} topic="deloads" />
      <SectionHeading className={styles.sectionLabel}>Core Lifts</SectionHeading>
      <div className={styles.liftChips}>
        {p.lifts.map((l) => <span key={l} className={styles.liftChip}>{l}</span>)}
      </div>
      {PRESET_BASE_SPECS[p.id] && (
        <>
          <SectionHeading className={styles.sectionLabel}>Sets per week</SectionHeading>
          <ProgramVolume specs={PRESET_BASE_SPECS[p.id]} inputs={volumeInputs} />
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
