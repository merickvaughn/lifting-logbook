import { parseEditorDeepLink, programEditorLink } from '../program-editor-link';

const CUSTOM_ID = '0b6f1c9e-4a52-4c1e-9d1b-1a2b3c4d5e6f';

describe('parseEditorDeepLink (#976)', () => {
  it('reads a custom program to edit', () => {
    expect(parseEditorDeepLink({ edit: CUSTOM_ID })).toEqual({ mode: 'edit', programId: CUSTOM_ID });
  });

  it('reads a template to clone by its catalog or core id, as the catalog id', () => {
    expect(parseEditorDeepLink({ clone: '531' })).toEqual({ mode: 'clone', templateId: '531' });
    expect(parseEditorDeepLink({ clone: '5-3-1' })).toEqual({ mode: 'clone', templateId: '531' });
    expect(parseEditorDeepLink({ clone: 'rpt' })).toEqual({ mode: 'clone', templateId: 'rpt' });
  });

  it.each([
    ['an edit id that is not a UUID', { edit: '5-3-1' }],
    ['an unknown template', { clone: 'nope' }],
    ['a repeated param', { edit: [CUSTOM_ID, CUSTOM_ID] }],
    ['nothing', {}],
  ])('ignores %s', (_label, params) => {
    expect(parseEditorDeepLink(params)).toBeNull();
  });
});

describe('programEditorLink (#976)', () => {
  it('edits a custom program', () => {
    expect(programEditorLink(CUSTOM_ID)).toEqual({ href: `/programs?edit=${CUSTOM_ID}`, label: 'Edit Program' });
  });

  it('customizes a copy of a built-in program, named by its catalog id', () => {
    expect(programEditorLink('5-3-1')).toEqual({ href: '/programs?clone=531', label: 'Customize Program' });
    expect(programEditorLink('leangains')).toEqual({ href: '/programs?clone=leangains', label: 'Customize Program' });
  });

  it('goes to the Programs page for an id that is neither', () => {
    expect(programEditorLink('not-a-program')).toEqual({ href: '/programs', label: 'Edit Program' });
  });
});
