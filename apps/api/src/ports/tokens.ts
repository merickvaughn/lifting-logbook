export const MACROCYCLE_DASHBOARD_REPOSITORY = Symbol('IMacrocycleDashboardRepository');
export const WORKOUT_REPOSITORY = Symbol('IWorkoutRepository');
export const TRAINING_MAX_REPOSITORY = Symbol('ITrainingMaxRepository');
export const LIFT_RECORD_REPOSITORY = Symbol('ILiftRecordRepository');
export const LIFTING_PROGRAM_SPEC_REPOSITORY = Symbol(
  'ILiftingProgramSpecRepository',
);
export const PROGRAM_PHILOSOPHY_REPOSITORY = Symbol(
  'IProgramPhilosophyRepository',
);
export const MACROCYCLE_PLANNING_AGENT = Symbol('IMacrocyclePlanningAgent');
/** The LLM client the import and supplement suggestions share (#1669). */
export const SUGGESTION_LLM_CLIENT = Symbol('SuggestionLlmClient');
export const IMPORT_SUGGESTION_USAGE = Symbol('IImportSuggestionUsage');
export const SUPPLEMENT_SUGGESTION_USAGE = Symbol('ISupplementSuggestionUsage');
export const SUPPLEMENT_LABEL_LOOKUP = Symbol('ISupplementLabelLookup');
export const AUTH_PROVIDER = Symbol('IAuthProvider');
export const WEB_SIGN_IN_TOKEN_ISSUER = Symbol('IWebSignInTokenIssuer');
export const REPOSITORY_FACTORY = Symbol('IRepositoryFactory');
