import Link from 'next/link';
import type { PhysiqueFocusOffer } from '@lifting-logbook/types';
import {
  focusBlockPath,
  focusBlockText,
  noFocusAreaText,
  sourceParts,
  startFocusPath,
  type PhysiqueFindingView,
} from '@lifting-logbook/view-models/physique';
import buttons from '@/components/button.module.css';
import { findingDomId } from './ids';
import styles from './physique.module.css';

/**
 * The ranked findings, largest first, each with the numbers behind it, its reference and source, a
 * note where its area is measured differently from that reference, and for each of its focus areas either the block already on it or Start a focus block.
 */
export default function FindingList({ findings }: { findings: readonly PhysiqueFindingView[] }) {
  return (
    <ol className={styles.findings}>
      {findings.map((finding, index) => (
        <li key={finding.id} id={findingDomId(finding.id)} className={styles.finding} tabIndex={-1}>
          <h3 className={styles.findingTitle}>
            <span className={styles.rank}>{index + 1}.</span> {finding.title}
            <span className={styles.checkTag}>{finding.checkLabel}</span>
          </h3>
          <p>{finding.summary}</p>
          <p className={styles.muted}>
            Reference: {finding.reference}. Source: <SourceText text={finding.source} />
          </p>
          {finding.note !== null && <p className={styles.muted}>{finding.note}</p>}
          <FocusOffers title={finding.title} offers={finding.focus} />
        </li>
      ))}
    </ol>
  );
}

/** A source line with each web address in it as a link a lifter can follow (#2385 re-review 25). */
function SourceText({ text }: { text: string }) {
  return (
    <>
      {sourceParts(text).map((part, i) =>
        part.isUrl ?
          <a key={i} href={part.text} rel="noreferrer" target="_blank">
            {part.text}
          </a>
        : part.text,
      )}
    </>
  );
}

function FocusOffers({ title, offers }: { title: string; offers: readonly PhysiqueFocusOffer[] }) {
  if (offers.length === 0) {
    return <p className={styles.muted}>{noFocusAreaText(title)}</p>;
  }
  return (
    <ul className={styles.offers}>
      {offers.map(({ area, block }) => (
        <li key={area}>
          {block === null ?
            <Link href={startFocusPath(area)} className={`${buttons.button} ${styles.offerButton}`}>
              Start a {area} focus block
            </Link>
          : <>
              {focusBlockText(area, block)}{' '}
              <Link href={focusBlockPath(block.id)}>Open the {area} focus block</Link>
            </>
          }
        </li>
      ))}
    </ul>
  );
}
