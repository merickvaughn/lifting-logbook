import type { WeightUnit } from '@lifting-logbook/types';
import type { ImportTarget } from '@lifting-logbook/view-models/import';
import type { ImportWizardContext } from '@lifting-logbook/view-models/importWizard';

/** The import wizard's state, dispatch and refs as the web app holds them: with a browser `File`. */
export type WizardContext = ImportWizardContext<File>;
export type WizardState = WizardContext['state'];
export type WizardDispatch = WizardContext['dispatch'];

export interface WizardProps {
  /** Where this user can import to. The first is preselected. */
  programs: ImportTarget[];
  /** A fetch behind `programs` failed, so it may be missing some, including the active one. */
  programsLoadFailed: boolean;
  /**
   * Display-only preference for a read-only conversion hint. Imported training-max values are
   * directly-known (see docs/standards/training-max-precision.md) and always committed in lbs, so
   * the editable weight value itself is never converted.
   */
  unit: WeightUnit;
}
