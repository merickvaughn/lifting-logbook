import { catalogProgramFor } from '@lifting-logbook/view-models';
import { isCustomProgramId } from './user-programs';

/**
 * Where the Programs page's editor opens when reached by a link (#976): a custom program loaded
 * under Edit Custom, or a built-in template selected under Clone Template, since a built-in
 * can't be changed in place. `templateId` is the catalog id, which the Clone Template list uses.
 */
export type EditorDeepLink = { mode: 'edit'; programId: string } | { mode: 'clone'; templateId: string };

/**
 * The editor deep link in `/programs?edit=<id>` or `/programs?clone=<id>`. `edit` must be a custom
 * program's UUID and `clone` a built-in template, by its catalog or core id; anything else is
 * ignored, and the page opens as usual.
 */
export function parseEditorDeepLink(params: {
  edit?: string | string[];
  clone?: string | string[];
}): EditorDeepLink | null {
  const edit = typeof params.edit === 'string' ? params.edit : undefined;
  if (edit && isCustomProgramId(edit)) return { mode: 'edit', programId: edit };
  const clone = typeof params.clone === 'string' ? catalogProgramFor(params.clone) : undefined;
  if (clone) return { mode: 'clone', templateId: clone.id };
  return null;
}

/**
 * The program page's link into the editor for the active program: edit a custom program, or
 * customize a copy of a built-in one. An id that is neither goes to the Programs page.
 */
export function programEditorLink(programId: string): { href: string; label: string } {
  if (isCustomProgramId(programId)) {
    return { href: `/programs?edit=${programId}`, label: 'Edit Program' };
  }
  const template = catalogProgramFor(programId);
  if (template) {
    return { href: `/programs?clone=${encodeURIComponent(template.id)}`, label: 'Customize Program' };
  }
  return { href: '/programs', label: 'Edit Program' };
}
