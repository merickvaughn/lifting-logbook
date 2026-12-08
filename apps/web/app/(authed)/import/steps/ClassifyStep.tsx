import Link from 'next/link';
import type { ImportPreviewResponse } from '@lifting-logbook/types';
import { IMPORT_KIND_LABEL } from '@lifting-logbook/view-models/import';
import type { ImportWizardController } from '../wizard/useImportWizard';
import styles from '../import.module.css';

function bucketClass(bucket: 'high' | 'medium' | 'low'): string {
  return bucket === 'high'
    ? styles.bucketHigh ?? ''
    : bucket === 'medium'
      ? styles.bucketMedium ?? ''
      : styles.bucketLow ?? '';
}

/** What the server took the file for, or a pick of destinations when it couldn't tell. */
export function ClassifyStep({ w, preview }: { w: ImportWizardController; preview: ImportPreviewResponse }) {
  const { model, source } = w;
  const { destination, availableKinds } = model;
  return (
    <>
      <h2 className={styles.stepTitle}>What we found</h2>
      {destination ? (
        <div className={styles.classifyCard}>
          <div>
            <span className={styles.destinationName}>
              {IMPORT_KIND_LABEL[destination]}
            </span>{' '}
            <span className={`${styles.confidenceBadge} ${bucketClass(preview.classification.bucket)}`}>
              {preview.classification.bucket} ·{' '}
              {Math.round(preview.classification.confidence * 100)}%
            </span>
          </div>
          {preview.classification.reasons.length > 0 && (
            <div>
              <p className={styles.stepHint}>Why this classification</p>
              <ul className={styles.reasonList}>
                {preview.classification.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}
          {preview.classification.alternatives.length > 0 && (
            <div>
              <p className={styles.stepHint}>Other possibilities considered</p>
              <ul className={styles.altList}>
                {preview.classification.alternatives.map((a) => (
                  <li key={a.type}>
                    {IMPORT_KIND_LABEL[a.type]} — {Math.round(a.confidence * 100)}%
                    {a.closeCall ? ' (close call)' : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {model.destinationUnavailable && (
            <p className={styles.infoBox}>
              A program file can only be imported into a custom program, because it rewrites
              the program&apos;s lifts and sets. Go back and pick a custom program, or{' '}
              <Link href="/programs">create one</Link>.
            </p>
          )}
        </div>
      ) : (
        <>
          <p className={styles.stepHint}>
            We couldn&apos;t confidently tell what this file is. Pick a destination,
            or skip it.
            {model.selectedProgram?.isTemplate &&
              ' A program file needs a custom program, so that option is hidden for this template.'}
          </p>
          <div className={styles.candidateList}>
            {availableKinds.map((kind) => {
              const alt = preview.classification.alternatives.find((a) => a.type === kind);
              const conf = alt ? Math.round(alt.confidence * 100) : null;
              return (
                <button
                  key={kind}
                  type="button"
                  className={styles.candidate}
                  onClick={() => source.handlePickDestination(kind)}
                >
                  <span>{IMPORT_KIND_LABEL[kind]}</span>
                  {conf !== null && <span className={styles.stepHint}>{conf}%</span>}
                </button>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
