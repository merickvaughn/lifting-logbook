import Link from 'next/link';
import type { PhysiqueFocusOffer } from '@lifting-logbook/types';
import { runLabel } from '@lifting-logbook/view-models';
import type { PhysiqueFindingView } from '@lifting-logbook/view-models/physique';
import buttons from '@/components/button.module.css';
import { findingDomId } from './ids';
import styles from './physique.module.css';

/** Focus setup with a new block for `area` filled in and not saved (#2276). */
function startFocusHref(area: string): string {
  return `/programs/focus?area=${encodeURIComponent(area)}`;
}

/** Focus setup opened at an existing block. */
function focusBlockHref(id: string): string {
  return `/programs/focus?block=${encodeURIComponent(id)}`;
}

/**
 * The ranked findings, largest first, each with the numbers behind it, its reference and source,
 * and for each of its focus areas either the block already on it or Start a focus block.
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
          <FocusOffers title={finding.title} offers={finding.focus} />
        </li>
      ))}
    </ol>
  );
}

/** A web address in a source line, without the punctuation that ends its sentence. */
const URL_IN_TEXT = /(https?:\/\/[^\s]*[^\s.,;:)])/;

/** A source line with each web address in it as a link a lifter can follow (#2385 re-review 25). */
function SourceText({ text }: { text: string }) {
  return (
    <>
      {text.split(URL_IN_TEXT).map((part, i) =>
        // `split` with a capturing group puts each address at an odd index.
        i % 2 === 1 ?
          <a key={i} href={part} rel="noreferrer" target="_blank">
            {part}
          </a>
        : part,
      )}
    </>
  );
}

function FocusOffers({ title, offers }: { title: string; offers: readonly PhysiqueFocusOffer[] }) {
  if (offers.length === 0) {
    return <p className={styles.muted}>{title} has no focus area, so this finding is for information.</p>;
  }
  return (
    <ul className={styles.offers}>
      {offers.map(({ area, block }) => (
        <li key={area}>
          {block === null ?
            <Link href={startFocusHref(area)} className={`${buttons.button} ${styles.offerButton}`}>
              Start a {area} focus block
            </Link>
          : <>
              {area} already has a focus block, {block.status === 'active' ? 'running' : 'queued'}{' '}
              {runLabel(block.rangeStart, block.rangeEnd)}.{' '}
              <Link href={focusBlockHref(block.id)}>Open the {area} focus block</Link>
            </>
          }
        </li>
      ))}
    </ul>
  );
}
