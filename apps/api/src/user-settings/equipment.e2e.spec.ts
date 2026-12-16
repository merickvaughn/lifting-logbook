// In-memory E2E for a lifter's equipment (#2287): GET and PUT /equipment, and equipment.csv through
// Download My Data, /import and undo. No saved list (null) and a saved empty list stay apart
// throughout.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { InjectOptions } from 'fastify';
import { strFromU8, unzipSync } from 'fflate';
import type {
  EquipmentItem,
  ImportCommitResponse,
  ImportPreviewResponse,
  ImportUndoResponse,
} from '@lifting-logbook/types';
import { EQUIPMENT_ITEMS } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

const PROGRAM = 'leangains';
const ALL = EQUIPMENT_ITEMS.map(({ id }) => id);

describe('Equipment (e2e, in-memory adapters, #2287)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Each test acts as its own user, since the in-memory factory keeps a bundle per user. */
  const as = (user: string) => {
    const inject = (options: InjectOptions) =>
      app
        .getHttpAdapter()
        .getInstance()
        .inject({ ...options, headers: { authorization: `Bearer ${user}`, ...options.headers } });
    const put = (body: unknown) =>
      inject({ method: 'PUT', url: '/equipment', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
    const save = async (equipment: EquipmentItem[] | null) => {
      const res = await put({ equipment });
      expect(res.statusCode).toBe(200);
      return res.json();
    };
    const stored = async () => (await inject({ method: 'GET', url: '/equipment' })).json<{ equipment: unknown }>().equipment;
    const upload = (mode: 'preview' | 'commit', csv: string, fields: Record<string, string> = {}) => {
      const boundary = '----EquipmentImportBoundary';
      return inject({
        method: 'POST',
        url: `/programs/${PROGRAM}/import?mode=${mode}&destination=equipment`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: [
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="equipment.csv"',
          'Content-Type: text/csv',
          '',
          csv,
          ...Object.entries(fields).flatMap(([name, value]) => [
            `--${boundary}`,
            `Content-Disposition: form-data; name="${name}"`,
            '',
            value,
          ]),
          `--${boundary}--`,
          '',
        ].join('\r\n'),
      });
    };
    const commit = async (csv: string, fields?: Record<string, string>) => {
      const res = await upload('commit', csv, fields);
      expect(res.statusCode).toBe(200);
      return res.json<ImportCommitResponse>();
    };
    const undo = async (batchId: string | undefined) =>
      (await inject({ method: 'POST', url: `/programs/${PROGRAM}/import/${batchId}/undo` })).json<ImportUndoResponse>();
    const csv = async (): Promise<string | undefined> => {
      const res = await inject({ method: 'GET', url: '/users/me/export' });
      expect(res.statusCode).toBe(200);
      const file = unzipSync(new Uint8Array(res.rawPayload))['equipment.csv'];
      return file && strFromU8(file);
    };
    return { put, save, stored, upload, commit, undo, csv };
  };

  describe('GET and PUT /equipment', () => {
    it('starts with no saved list, saves one in checklist order, keeps an empty one apart, and clears it', async () => {
      const user = as('equipment-crud');
      expect(await user.stored()).toBeNull();

      expect(await user.save(['bands', 'barbell'])).toEqual({ equipment: ['barbell', 'bands'] });
      expect(await user.stored()).toEqual(['barbell', 'bands']);

      expect(await user.save([])).toEqual({ equipment: [] });
      expect(await user.stored()).toEqual([]);

      expect(await user.save(null)).toEqual({ equipment: null });
      expect(await user.stored()).toBeNull();
    });

    it("is the lifter's own", async () => {
      await as('equipment-own').save(['rack']);
      expect(await as('equipment-own-other').stored()).toBeNull();
    });

    it.each([
      ['a body without the field', {}],
      ['a string', { equipment: 'barbell' }],
      ['an item off the checklist', { equipment: ['barbell', 'treadmill'] }],
      ['an item named twice', { equipment: ['barbell', 'barbell'] }],
      ['a null item', { equipment: [null] }],
    ])('refuses %s and keeps the list', async (_name, body) => {
      const user = as('equipment-refused');
      await user.save(['rack']);
      expect((await user.put(body)).statusCode).toBe(400);
      expect(await user.stored()).toEqual(['rack']);
    });
  });

  describe('equipment.csv', () => {
    it('is left out of the download when no list is saved, and has every item when one is', async () => {
      const user = as('equipment-export');
      expect(await user.csv()).toBeUndefined();
      await user.save(['rack']);
      const lines = (await user.csv())?.trim().split(/\r?\n/) ?? [];
      expect(lines).toHaveLength(ALL.length + 1);
      expect(lines.slice(0, 3)).toEqual(['Equipment,Have', 'Barbell and plates,No', 'Squat or power rack,Yes']);
    });

    it.each<[string, EquipmentItem[]]>([
      ['a list', ['barbell', 'dumbbells']],
      ['an empty list', []],
    ])('restores %s into an account with none, and undo leaves it with none again', async (name, list) => {
      const from = as(`equipment-from-${name}`);
      const to = as(`equipment-to-${name}`);
      await from.save(list);

      const done = await to.commit((await from.csv()) ?? '');
      expect(done).toMatchObject({ created: ALL.length, updated: 0, skipped: 0 });
      expect(await to.stored()).toEqual(list);

      expect(await to.undo(done.batchId)).toMatchObject({ restored: 1, skipped: 0 });
      expect(await to.stored()).toBeNull();
    });

    it('previews what each row changes, without saving it', async () => {
      const user = as('equipment-preview');
      await user.save(['barbell']);
      const res = await user.upload('preview', 'Equipment,Have\nBarbell and plates,Yes\nKettlebells,Yes\n');
      expect(res.statusCode).toBe(200);
      const body = res.json<ImportPreviewResponse>();
      expect(body.classification.type).toBe('equipment');
      expect(body.preview?.deltas).toEqual([
        expect.objectContaining({ key: 'Barbell and plates', kind: 'skip' }),
        expect.objectContaining({ key: 'Kettlebells', kind: 'update', before: 'Don’t have it', after: 'Have it' }),
      ]);
      expect(await user.stored()).toEqual(['barbell']);
    });

    it('keeps an item the file does not name or the lifter excluded, and undo restores the earlier list', async () => {
      const user = as('equipment-overlay');
      await user.save(['barbell', 'bands']);
      const done = await user.commit('Equipment,Have\nBarbell and plates,No\nKettlebells,Yes\nrack,Yes\n', {
        excludeKeys: JSON.stringify(['Kettlebells']),
      });
      expect(await user.stored()).toEqual(['rack', 'bands']);

      await user.undo(done.batchId);
      expect(await user.stored()).toEqual(['barbell', 'bands']);
    });

    it('with no saved list, counts an item the file does not name as one the lifter has', async () => {
      const user = as('equipment-partial');
      await user.commit('Equipment,Have\nBattle ropes,No\n');
      expect(await user.stored()).toEqual(ALL.filter((id) => id !== 'battle-ropes'));
    });

    it('does not undo over a list changed since the import', async () => {
      const user = as('equipment-undo-changed');
      const done = await user.commit('Equipment,Have\nBattle ropes,No\n');
      await user.save(['bands']);
      const undone = await user.undo(done.batchId);
      expect(undone).toMatchObject({ restored: 0, skipped: 1, flagged: [{ reason: 'equipment changed after import' }] });
      expect(await user.stored()).toEqual(['bands']);
    });

    it('saves nothing when a row cannot be read', async () => {
      const user = as('equipment-bad-row');
      const res = await user.upload('commit', 'Equipment,Have\nTreadmill,Yes\nBands,Yes\n');
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(await user.stored()).toBeNull();
    });
  });
});
