import { MacrocycleDashboard } from '@lifting-logbook/core';

export interface IMacrocycleDashboardRepository {
  getMacrocycleDashboard(program: string): Promise<MacrocycleDashboard>;

  saveMacrocycleDashboard(dashboard: MacrocycleDashboard): Promise<void>;

  /**
   * Leaves the program with no current macrocycle, as ending one without starting the next does
   * when the lifter moves to another program (#2316). The macrocycle's own rows stay. A no-op with
   * none.
   */
  deleteMacrocycleDashboard(program: string): Promise<void>;
}
