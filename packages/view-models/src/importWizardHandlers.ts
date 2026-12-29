import { createAssignActions } from './importWizardAssign';
import { createCommitActions } from './importWizardCommit';
import type { ImportWizardContext } from './importWizardPorts';
import { createImportWizardResets } from './importWizardResets';
import { createReviewActions } from './importWizardReview';
import { createSourceActions } from './importWizardSource';

/**
 * Every step handler, built from one render's context. The overwrite reads aren't here: a React
 * effect calls them, so each app keeps them stable across renders with
 * `createOverwriteReads` (`./importWizardOverwriteReads`), keyed on the program.
 */
export function createImportWizardHandlers<F>(ctx: ImportWizardContext<F>) {
  const resets = createImportWizardResets(ctx.dispatch, ctx.refs);
  const assign = createAssignActions(ctx, resets);
  return {
    resets,
    assign,
    source: createSourceActions(ctx, resets),
    review: createReviewActions(ctx),
    commit: createCommitActions(ctx, assign),
  };
}

export type ImportWizardHandlers = ReturnType<typeof createImportWizardHandlers>;
