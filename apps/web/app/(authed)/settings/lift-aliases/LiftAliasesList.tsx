'use client';

import { useEffect, useRef, useState } from 'react';
import type { LiftAliasResponse } from '@lifting-logbook/types';
import { deleteLiftAlias } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import buttons from '@/components/button.module.css';

/**
 * The lifter's lift aliases (#1574): spellings an import remembered, each with the lift it means.
 * Removing one changes no row already imported; the next import of that spelling asks again.
 *
 * Focus moves to the heading once a Remove button goes away, and to the error when a remove fails,
 * since the disabled button loses it either way.
 */
export default function LiftAliasesList({ initialAliases }: { initialAliases: LiftAliasResponse[] }) {
  const [aliases, setAliases] = useState(initialAliases);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  async function remove(alias: LiftAliasResponse) {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      await deleteLiftAlias(alias.id);
      setAliases((list) => list.filter((a) => a.id !== alias.id));
      setStatus(`Removed ${alias.name}.`);
      heading.current?.focus();
    } catch (err) {
      logClientError('deleteLiftAlias', err, { aliasId: alias.id });
      setError('Couldn’t remove the alias. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 ref={heading} tabIndex={-1}>
        Lift Aliases
      </h2>
      <p>
        When you import a sheet and tick <strong>Remember for future imports</strong> next to a lift,
        later imports read that spelling as the lift you chose. Removing an alias doesn’t change sets
        already imported.
      </p>
      {aliases.length === 0 ?
        <p>No aliases yet.</p>
      : <ul aria-label="Your lift aliases">
          {aliases.map((a) => (
            <li key={a.id}>
              <strong>{a.name}</strong> <span>means {a.lift}</span>{' '}
              <button type="button" className={buttons.button} disabled={busy} onClick={() => void remove(a)}>
                Remove {a.name}
              </button>
            </li>
          ))}
        </ul>
      }
      <p role="status">{status}</p>
      {error && (
        <p role="alert" ref={alert} tabIndex={-1}>
          {error}
        </p>
      )}
    </section>
  );
}
