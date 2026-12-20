import { MacrocycleDashboard } from '@lifting-logbook/core';

export interface IMacrocycleDashboardRepository {
  getMacrocycleDashboard(program: string): Promise<MacrocycleDashboard>;

  saveMacrocycleDashboard(dashboard: MacrocycleDashboard): Promise<void>;

  /**
   * Leaves the program with no current macrocycle, as ending one without starting the next does
   * when the lifter moves to another program (#2316). The macrocycle's own rows stay. Says whether
   * there was one to remove: false means another request ended it first.
   */
  deleteMacrocycleDashboard(program: string): Promise<boolean>;
}
