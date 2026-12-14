import { liftDemoLink } from '@lifting-logbook/view-models';
import styles from './HowToLink.module.css';

/**
 * A small "How to" link to a short video of the lift (#2284, #2292): the lifter's own link, the
 * catalog's curated video, or a YouTube search for the lift's form. A plain link that opens in a
 * new tab, so the page loads nothing from YouTube until it is tapped and the workout stays open.
 */
export default function HowToLink({
  liftName,
  lifterUrl,
  className,
}: {
  liftName: string;
  lifterUrl?: string | null;
  className?: string;
}) {
  const link = liftDemoLink(liftName, lifterUrl);
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      className={`${styles.link} focus-ring${className ? ` ${className}` : ''}`}
      aria-label={link.accessibleName}
      data-kind={link.kind}
    >
      {link.label}
      <span aria-hidden="true" className={styles.arrow}>
        ↗
      </span>
    </a>
  );
}
