// The settings of the publishing module and the import from bookrr (issue #205)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { ImportError, parseMissingExport } from './import.js';
import { SettingsError, minutesOf, readSettings, saveSettings, settingsView } from './settings.js';

/** The Setting table in memory, as much of Prisma as the settings use. */
const fakePrisma = () => {
  const rows = new Map<string, string>();
  const setting = {
    findMany: async ({ where }: { where: { key: { startsWith: string } } }) =>
      [...rows].filter(([k]) => k.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value })),
    upsert: async ({ where, create, update }: { where: { key: string }; create: { value: string }; update: { value: string } }) =>
      rows.set(where.key, rows.has(where.key) ? update.value : create.value),
    deleteMany: async ({ where }: { where: { key: string } }) => rows.delete(where.key),
  };
  return { rows, prisma: { setting, $transaction: (ops: Promise<unknown>[]) => Promise.all(ops) } as unknown as PrismaClient };
};

test('settings: the environment wins and locks, else the GUI, else the default; keys never shown', async () => {
  const { rows, prisma } = fakePrisma();
  const env = { UNIT3D_URL: 'https://tracker.example.invalid', UNIT3D_API_KEY: '' };
  await saveSettings(prisma, { PROWLARR_URL: 'http://192.0.2.10:9696/', UNIT3D_API_KEY: 'segreta', PUBLISH_CHECK_AT: '3:30' }, env);
  assert.equal(rows.get('publish_setting_PROWLARR_URL'), 'http://192.0.2.10:9696');
  assert.equal(rows.get('publish_setting_PUBLISH_CHECK_AT'), '03:30');

  const s = await readSettings(prisma, env);
  assert.deepEqual([s.UNIT3D_URL, s.UNIT3D_API_KEY, s.PROWLARR_URL, s.MDBLIST_API_KEY, s.PUBLISH_CHECK_AT], [
    'https://tracker.example.invalid',
    'segreta',
    'http://192.0.2.10:9696',
    '',
    '03:30',
  ]);
  const view = new Map((await settingsView(prisma, env)).map((v) => [v.key, v]));
  assert.deepEqual(view.get('UNIT3D_URL'), { key: 'UNIT3D_URL', value: 'https://tracker.example.invalid', secret: false, set: true, locked: true });
  assert.deepEqual(view.get('UNIT3D_API_KEY'), { key: 'UNIT3D_API_KEY', value: '', secret: true, set: true, locked: false });
  assert.equal(view.get('MDBLIST_API_KEY')!.set, false);

  // Locked by the environment, unknown, invalid: refused; "" removes the saved value
  await assert.rejects(saveSettings(prisma, { UNIT3D_URL: 'https://other.example.invalid' }, env), SettingsError);
  await assert.rejects(saveSettings(prisma, { NOPE: 'x' }, env), SettingsError);
  await assert.rejects(saveSettings(prisma, { PROWLARR_URL: 'ftp://192.0.2.10' }, env), SettingsError);
  // bookrr is no longer a setting: the uploads come from the tracker (issue #211)
  await assert.rejects(saveSettings(prisma, { BOOKRR_URL: 'http://192.0.2.10:8080' }, env), SettingsError);
  await assert.rejects(saveSettings(prisma, { PUBLISH_CHECK_AT: '25:00' }, env), SettingsError);
  // The ladders of the qualities (issue #219): the default, written the usual way, refused when not one
  assert.equal(s.QUALITY_LADDER_MOVIES, '2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL');
  assert.equal(s.QUALITY_LADDER_SERIES, '2160p WEB-DL, 1080p WEB-DL');
  await saveSettings(prisma, { QUALITY_LADDER_SERIES: 'web-dl 2160P,  Full Disc 1080p' }, env);
  assert.equal(rows.get('publish_setting_QUALITY_LADDER_SERIES'), '2160p WEB-DL, 1080p Remux');
  await assert.rejects(saveSettings(prisma, { QUALITY_LADDER_MOVIES: '1080p BluRay' }, env), /QUALITY_LADDER_MOVIES: "1080p BluRay": the type is one of/);
  await saveSettings(prisma, { UNIT3D_API_KEY: '' }, env);
  assert.equal(rows.has('publish_setting_UNIT3D_API_KEY'), false);

  // The plan's webhook (issue #218): checked when saved, the headers never shown
  await saveSettings(prisma, { PLAN_WEBHOOK_URL: 'https://list.example.org/api/entries', PLAN_WEBHOOK_METHOD: 'put', PLAN_WEBHOOK_HEADERS: 'Authorization: Bearer x' }, env);
  assert.equal(rows.get('publish_setting_PLAN_WEBHOOK_METHOD'), 'PUT');
  assert.equal(new Map((await settingsView(prisma, env)).map((v) => [v.key, v])).get('PLAN_WEBHOOK_HEADERS')!.value, '');
  assert.equal((await readSettings(prisma, {})).PLAN_WEBHOOK_BODY, '');
  await assert.rejects(saveSettings(prisma, { PLAN_WEBHOOK_URL: 'list.example.org' }, env), SettingsError);
  await assert.rejects(saveSettings(prisma, { PLAN_WEBHOOK_METHOD: 'DELETE' }, env), SettingsError);
  await assert.rejects(saveSettings(prisma, { PLAN_WEBHOOK_HEADERS: 'Bearer x' }, env), SettingsError);
  await assert.rejects(saveSettings(prisma, { PLAN_WEBHOOK_BODY: '{"tmdb_id":{{tmdb_id}}' }, env), /PLAN_WEBHOOK_BODY: the body starts like JSON/);

  // ListO's address (issue #234): without the last slash
  await saveSettings(prisma, { LISTO_URL: 'https://list.example.org/' }, env);
  assert.equal(rows.get('publish_setting_LISTO_URL'), 'https://list.example.org');
  await assert.rejects(saveSettings(prisma, { LISTO_URL: 'list.example.org' }, env), SettingsError);

  assert.deepEqual([minutesOf('04:00'), minutesOf('23:59'), minutesOf('24:00'), minutesOf('4'), minutesOf('')], [240, 1439, null, null, null]);
});

test('import: the missing films out of bookrr export', () => {
  const data = parseMissingExport({
    format: 1,
    bookrrVersion: '0.46.0',
    exportedAt: '2026-10-11T00:00:00Z',
    tables: {
      gap_groups: [{ kind: 'saga', key: 'collection:9', title: 'Saga Nove', missing: 3, data: '{"format":2}', checked_at: '2026-10-10T04:00:00Z' }],
      gap_marks: [{ kind: 'saga', group_key: 'collection:9', action: 'accept', quality: '', unit: 42, torrent: 7, value: '', created_at: '2026-10-10T04:00:00Z' }],
      gap_lists: [{ id: 4, source: 'mdblist', path: 'me/x', title: 'Ics', created_at: '2026-10-10T04:00:00Z' }],
      release_plan: [{ id: 1, title: 'not read here' }],
    },
    settings: { gaps_saga_min_type: 'Encode', gaps_banned_groups: '["ZETA"]', plan_client_id: '3' },
  });
  assert.deepEqual(data.groups, [{ kind: 'saga', key: 'collection:9', title: 'Saga Nove', missing: 3, data: '{"format":2}', checkedAt: '2026-10-10T04:00:00Z' }]);
  assert.deepEqual(data.marks[0], { kind: 'saga', groupKey: 'collection:9', action: 'accept', quality: '', unit: 42, torrent: 7, value: '', createdAt: '2026-10-10T04:00:00Z' });
  assert.deepEqual(data.lists, [{ id: 4, source: 'mdblist', path: 'me/x', title: 'Ics', createdAt: '2026-10-10T04:00:00Z' }]);
  assert.deepEqual(data.settings, { publish_gaps_saga_min_type: 'Encode', publish_gaps_banned_groups: '["ZETA"]' });

  for (const bad of [null, {}, { format: 2, tables: {} }, { format: 1 }, { format: 1, tables: { gap_groups: {} } }, { format: 1, tables: { gap_groups: [{ kind: 'saga', key: 'k', data: '{' }] } }]) {
    assert.throws(() => parseMissingExport(bad), ImportError, JSON.stringify(bad));
  }
});
