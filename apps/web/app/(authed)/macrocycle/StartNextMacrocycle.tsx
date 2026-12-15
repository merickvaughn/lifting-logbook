'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { UserWorkoutSchedule, WeightUnit } from '@lifting-logbook/types';
import type { ProgramChoice } from '@/lib/programChoices';
import NextMacrocycleForm from './NextMacrocycleForm';
import styles from './StartNextMacrocycle.module.css';

interface Props {
  program: string;
  programName: string;
  maxCount: number;
  /** The programs the macrocycle can be on (#2317). Custom programs can be missing, and the form adds them (#2368). */
  programs: ProgramChoice[];
  schedule: UserWorkoutSchedule | null;
  unit: WeightUnit;
}

/**
 * Shown by /macrocycle when the active program has training maxes but no current macrocycle,
 * for instance after an import's Replace removed it (#1550). Nothing ends here: the form starts a
 * macrocycle on the active program or another one (#2317), from the training maxes the lifter
 * reviews, which onboarding, where the lifter used to land, would overwrite.
 */
export default function StartNextMacrocycle({ program, programName, maxCount, programs, schedule, unit }: Props) {
  const router = useRouter();
  const maxesLabel = maxCount === 1 ? '1 training max' : `${maxCount} training maxes`;

  return (
    <div className={styles.page}>
      <NextMacrocycleForm
        fromProgram={program}
        endingMacrocycleNum={null}
        programs={programs}
        schedule={schedule}
        unit={unit}
        heading={{ text: 'Start your next macrocycle', level: 'h1' }}
        intro={
          // "active", as History labels it, so no current macrocycle doesn't read as no program (#2002).
          `${programName} is your active program, and it has no macrocycle in progress. You have ` +
          `${maxesLabel} for it. Your training maxes, their history and your logged sets stay as they are ` +
          'unless you change a max below.'
        }
        onStarted={(result) => {
          router.push(`/macrocycle/${result.dashboard.macrocycleNum}`);
          router.refresh();
        }}
        // Another tab started one meanwhile, so /macrocycle forwards to it.
        onNotCurrent={() => {
          router.push('/macrocycle');
          router.refresh();
        }}
      />
      {/* Training between macrocycles is common, and it needs no macrocycle (#1577). */}
      <p className={styles.text}>
        Training before you start? <Link href="/non-cycle/new">Record a non-cycle workout</Link>
      </p>
    </div>
  );
}
