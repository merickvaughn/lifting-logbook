import 'reflect-metadata';
import { ImportController } from './import.controller';
import { RLS_READ_BEFORE_TX_KEY, RLS_TX_MAX_WAIT_KEY, RLS_TX_TIMEOUT_KEY } from '../adapters/prisma/rls-context';
import { IMPORT_REPLACE_TX_TIMEOUT_MS, IMPORT_TX_MAX_WAIT_MS } from '../adapters/prisma/prisma-tx.util';
import { readImportForm } from './import-file.util';

describe('ImportController RLS transaction budget', () => {
  // The production import path runs inside the per-request RLS transaction, whose
  // timeout the interceptor reads from @RlsTxTimeout metadata. Without this, a large
  // (within-limit) commit would P2028 at the 15s default instead of the import budget
  // (#532) — the per-row IMPORT_BATCH_TX_OPTIONS only governs the self-opened-tx path.
  // Both routes can replace or restore stored history, so they get a restore's budget (#1182).
  it('annotates the import handler with the replacing-import transaction budget', () => {
    const timeout = Reflect.getMetadata(RLS_TX_TIMEOUT_KEY, ImportController.prototype.import);
    expect(timeout).toBe(IMPORT_REPLACE_TX_TIMEOUT_MS);
  });

  it('annotates the undo handler with the replacing-import transaction budget', () => {
    const timeout = Reflect.getMetadata(RLS_TX_TIMEOUT_KEY, ImportController.prototype.undoImport);
    expect(timeout).toBe(IMPORT_REPLACE_TX_TIMEOUT_MS);
  });

  // The interceptor forwards these; rls.interceptor.spec.ts proves it does (#924, #925).
  it('gives the import and undo handlers an import connection wait', () => {
    expect(Reflect.getMetadata(RLS_TX_MAX_WAIT_KEY, ImportController.prototype.import)).toBe(IMPORT_TX_MAX_WAIT_MS);
    expect(Reflect.getMetadata(RLS_TX_MAX_WAIT_KEY, ImportController.prototype.undoImport)).toBe(IMPORT_TX_MAX_WAIT_MS);
  });

  it('reads the import form before the transaction opens', () => {
    expect(Reflect.getMetadata(RLS_READ_BEFORE_TX_KEY, ImportController.prototype.import)).toBe(readImportForm);
  });
});
