'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { CUSTOM_PROGRAM_WEEKS, PROGRAMS, templateWeeks } from '@lifting-logbook/view-models';
import type {
  BarbellComplexResponse,
  CustomProgramResponse,
  CustomProgramSummaryResponse,
  ProposedAdditionResponse,
} from '@lifting-logbook/types';
import { proposedAdditionsFor } from '@lifting-logbook/view-models';
import { fetchProposedAdditions } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { deleteCustomProgram, fetchCustomProgram } from './actions';
import type { VolumeResolverInputs } from '@/lib/volumeResolvers';
import type { EditorDeepLink } from '@/lib/program-editor-link';
import ProgramEditor from './ProgramEditor';
import styles from './programs.module.css';

type EditorMode = 'new' | 'clone' | 'edit';

type Props = {
  activeProgram: string | null;
  defaultWeightIncrement: number | null;
  customPrograms: CustomProgramSummaryResponse[];
  complexes: BarbellComplexResponse[] | null;
  volumeInputs: VolumeResolverInputs;
  /** Opens on this program: loaded under Edit Custom, or selected under Clone Template (#976). */
  deepLink?: EditorDeepLink | null;
  onProgramSaved: (id: string) => void;
};

const ALL_TEMPLATES = PROGRAMS;

export default function EditorTab({
  activeProgram,
  defaultWeightIncrement,
  customPrograms: initialPrograms,
  complexes,
  volumeInputs,
  deepLink = null,
  onProgramSaved,
}: Props) {
  const [subTab, setSubTab] = useState<EditorMode>(deepLink?.mode ?? 'new');
  const [editingProgram, setEditingProgram] = useState<CustomProgramResponse | null>(null);
  const [cloneTemplateId, setCloneTemplateId] = useState<string>(
    deepLink?.mode === 'clone' ? deepLink.templateId : (ALL_TEMPLATES[0]?.id ?? ''),
  );
  const [programs, setPrograms] = useState(initialPrograms);
  const [isDeleting, startDelete] = useTransition();
  const [, startFetch] = useTransition();
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  // The proposed additions, each listed under the program it names (#2854); null when they
  // couldn't be read, which leaves the lists out. Read again each time the list of programs shows,
  // as the editor may have changed them.
  const [proposed, setProposed] = useState<ProposedAdditionResponse[] | null>(null);
  const showsPrograms = subTab === 'edit' && editingProgram === null;
  useEffect(() => {
    if (!showsPrograms) return;
    let cancelled = false;
    // Through a promise, so a fetch that throws at once is caught like one that rejects.
    Promise.resolve()
      .then(() => fetchProposedAdditions())
      .then(
        (entries) => {
          if (!cancelled) setProposed(entries);
        },
        (err: unknown) => {
          logClientError('fetchProposedAdditions', err);
          if (!cancelled) setProposed(null);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [showsPrograms]);

  function handleSaved(id: string) {
    onProgramSaved(id);
    setEditingProgram(null);
    setSubTab('new');
  }

  function handleDeleteConfirmed(id: string) {
    setConfirmingDeleteId(null);
    setError(null);
    startDelete(async () => {
      try {
        await deleteCustomProgram(id);
        setPrograms((prev) => prev.filter((p) => p.id !== id));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to delete program.');
      }
    });
  }

  function handleEditClick(id: string) {
    setError(null);
    setFetchingId(id);
    startFetch(async () => {
      try {
        const full = await fetchCustomProgram(id);
        setEditingProgram(full);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load program.');
      } finally {
        setFetchingId(null);
      }
    });
  }

  // A link to edit a custom program loads it, once (#976). A failed load leaves the Edit Custom
  // list showing, with the error above it. The ref only stops StrictMode's second effect run
  // from fetching twice; a different link remounts this tab (the page keys ProgramsTabs on it).
  // handleEditClick is left out of the dependencies because it is recreated on every render
  // and only reads setters.
  const deepLinkLoaded = useRef(false);
  useEffect(() => {
    if (deepLink?.mode !== 'edit' || deepLinkLoaded.current) return;
    deepLinkLoaded.current = true;
    handleEditClick(deepLink.programId);
  }, [deepLink]);

  if (editingProgram) {
    return (
      <ProgramEditor
        mode="edit"
        existing={editingProgram}
        activeProgram={activeProgram}
        defaultWeightIncrement={defaultWeightIncrement}
        complexes={complexes}
        volumeInputs={volumeInputs}
        customPrograms={programs}
        onSaved={handleSaved}
        onCancel={() => setEditingProgram(null)}
      />
    );
  }

  return (
    <div>
      <div className={styles.subTabs}>
        {(['new', 'clone', 'edit'] as EditorMode[]).map((tab) => (
          <button
            key={tab}
            type="button"
            className={`${styles.subTab} ${subTab === tab ? styles.subTabActive : ''}`}
            onClick={() => { setSubTab(tab); setError(null); }}
          >
            {tab === 'new' ? 'New Program' : tab === 'clone' ? 'Clone Template' : 'Edit Custom'}
          </button>
        ))}
      </div>

      {error && <p role="alert" className={styles.errorNote}>{error}</p>}

      {subTab === 'new' && (
        <ProgramEditor
          mode="new"
          activeProgram={activeProgram}
          defaultWeightIncrement={defaultWeightIncrement}
          complexes={complexes}
          volumeInputs={volumeInputs}
          customPrograms={programs}
          onSaved={handleSaved}
          onCancel={() => {}}
        />
      )}

      {subTab === 'clone' && (
        <div>
          {/* Shown on every visit to Clone Template; Customize Program on the program page
              lands here for a built-in program (#976). */}
          <p className={styles.infoText}>
            A built-in program can’t be changed. Save a copy of it, and the copy is yours to edit.
          </p>
          {templateWeeks(cloneTemplateId) > CUSTOM_PROGRAM_WEEKS && (
            <p role="note" className={styles.infoText}>
              This program plans {templateWeeks(cloneTemplateId)} weeks, but a copy holds{' '}
              {CUSTOM_PROGRAM_WEEKS}. The copy starts with weeks 1 to {CUSTOM_PROGRAM_WEEKS}, and the
              later weeks, such as a deload, are left out.
            </p>
          )}
          <div className={styles.formField}>
            <label className={styles.formLabel} htmlFor="clone-template">Template to Clone</label>
            <select
              id="clone-template"
              className={styles.formSelect}
              value={cloneTemplateId}
              onChange={(e) => setCloneTemplateId(e.target.value)}
            >
              {ALL_TEMPLATES.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div style={{ marginTop: '1rem' }}>
            <ProgramEditor
              key={cloneTemplateId}
              mode="clone"
              baseTemplateId={cloneTemplateId}
              activeProgram={activeProgram}
              defaultWeightIncrement={defaultWeightIncrement}
              complexes={complexes}
              customPrograms={programs}
              onSaved={handleSaved}
              onCancel={() => setSubTab('new')}
            />
          </div>
        </div>
      )}

      {subTab === 'edit' && (
        <div>
          {programs.length === 0 ? (
            <p className={styles.emptyState}>No custom programs yet. Create one in the New Program tab.</p>
          ) : (
            <div className={styles.customProgramList}>
              {programs.map((p) => (
                <div key={p.id} className={styles.customProgramItem}>
                  <div style={{ flex: 1 }}>
                    <span className={styles.customProgramName}>{p.name}</span>
                    {p.description && (
                      <span className={styles.customProgramMeta}> — {p.description}</span>
                    )}
                    {p.id === activeProgram && (
                      <span className={styles.currentBadge} style={{ marginLeft: '0.5rem' }}>Active</span>
                    )}
                    <ProposedForProgram entries={proposed} programId={p.id} programName={p.name} />
                  </div>
                  <div className={styles.programActions} style={{ marginTop: 0 }}>
                    {confirmingDeleteId === p.id ? (
                      <>
                        <span className={styles.infoText} style={{ marginBottom: 0 }}>Delete permanently?</span>
                        <button
                          type="button"
                          className={styles.btnDanger}
                          onClick={() => handleDeleteConfirmed(p.id)}
                          disabled={isDeleting}
                        >
                          {isDeleting ? 'Deleting…' : 'Yes, delete'}
                        </button>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          onClick={() => setConfirmingDeleteId(null)}
                          disabled={isDeleting}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          onClick={() => handleEditClick(p.id)}
                          disabled={fetchingId !== null || isDeleting}
                        >
                          {fetchingId === p.id ? 'Loading…' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          className={styles.btnDanger}
                          onClick={() => setConfirmingDeleteId(p.id)}
                          disabled={isDeleting || fetchingId !== null}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The proposed additions naming a program, read-only, under its name in the list (#2854). Nothing
 * when there are none, or when the list couldn't be read.
 */
function ProposedForProgram({
  entries,
  programId,
  programName,
}: {
  entries: readonly ProposedAdditionResponse[] | null;
  programId: string;
  programName: string;
}) {
  const mine = entries === null ? [] : proposedAdditionsFor(entries, programId);
  if (mine.length === 0) return null;
  return (
    <div className={styles.proposedReadOnly}>
      <span className={styles.customProgramMeta}>Proposed additions:</span>
      <ul aria-label={`Proposed additions for ${programName}`}>
        {mine.map((e) => (
          <li key={e.id}>
            {e.liftName}
            {e.day !== null && `, Day ${e.day}`}
            {e.note && <span className={styles.customProgramMeta}> ({e.note})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
