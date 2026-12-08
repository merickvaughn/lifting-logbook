import { resolveDeploymentEnvironment } from '../../../lib/deployment-environment';
import styles from './settings.module.css';

const REPO_URL = 'https://github.com/merickvaughn/lifting-logbook';

/**
 * Which build this is, and what comes next (#1878). Nothing here is edited per
 * deploy: GIT_SHA and COMMIT_DATE are baked into the web image at build time
 * (apps/web/Dockerfile), and they are read when the page is requested, because
 * neither exists while `next build` runs.
 */
export function AppVersion() {
  // The Dockerfile defaults GIT_SHA to 'unknown'; outside Docker it is unset.
  const sha = process.env.GIT_SHA;
  const isBuild = !!sha && sha !== 'unknown';
  const environment = resolveDeploymentEnvironment();
  const date = process.env.COMMIT_DATE;

  return (
    <section aria-labelledby="settings-about-heading" className={styles.version}>
      <h2 id="settings-about-heading" className={styles.groupHeading}>
        About
      </h2>
      <p>
        {isBuild ? (
          <>
            Version {date ? `${date} · ` : null}
            <a href={`${REPO_URL}/commit/${sha}`} target="_blank" rel="noopener noreferrer">
              {sha.slice(0, 7)}
            </a>
            {environment === 'production' ? null : ` · ${environment}`}
          </>
        ) : (
          'Local build'
        )}
      </p>
      <p className={styles.versionLinks}>
        <span>On GitHub:</span>
        {isBuild ? (
          <a href={`${REPO_URL}/compare/${sha}...main`} target="_blank" rel="noopener noreferrer">
            Merged but not yet deployed
          </a>
        ) : null}
        <a href={`${REPO_URL}/blob/main/ROADMAP.md`} target="_blank" rel="noopener noreferrer">
          Roadmap
        </a>
      </p>
    </section>
  );
}
