import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import type { DyadrrReport } from './jobs.js';
import { JobReports } from './jobReports.js';
import { reportFileName } from './reportName.js';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATION = path.join(ROOT, 'prisma/migrations/20261230000000_job_reports/migration.sql');

let dir: string;
let prisma: PrismaClient;

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wayfinderr-reports-'));
  const url = `file:${path.join(dir, 'test.db')}`;
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
  prisma = new PrismaClient({ datasources: { db: { url } } });
});
after(async () => {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

const report = (decision: string, code?: string) => ({ format: 1, dyadrr: '0.43.0', decision, reasons: code ? [{ code, message: '' }] : [] }) as unknown as DyadrrReport;

test('every report stays, newest first, by kind and by name, a page at a time', async () => {
  const reports = new JobReports(prisma);
  const keep = async (job: string, command: 'analyze' | 'merge' | 'dovi', file: string, r: DyadrrReport | null, day: number) => {
    await reports.keep({ job, command, files: [`/films/${file}`, '/films/other.mkv'], pairId: command === 'dovi' ? null : 'p1' }, r);
    if (r) await prisma.jobReport.update({ where: { job }, data: { createdAt: new Date(Date.UTC(2026, 11, day)) } });
  };
  await keep('a1', 'analyze', 'Il Faro Spento.mkv', report('refused', 'NO_MATCH'), 1);
  // The same pair again: the first one stays
  await keep('a2', 'analyze', 'Il Faro Spento.mkv', report('eligible'), 2);
  await keep('m1', 'merge', 'Il Faro Spento.mkv', report('eligible'), 3);
  await keep('d1', 'dovi', 'Onde Lunghe S01E01.mkv', report('refused', 'DOVI_FRAMING_DIFFERS'), 4);
  // Ended without a report: there is nothing to keep
  await keep('x', 'dovi', 'Onde Lunghe S01E02.mkv', null, 5);

  const jobs = async (query: object) => (await reports.list({ limit: 10, ...query })).reports.map((r) => r.job);
  assert.deepEqual(await jobs({}), ['d1', 'm1', 'a2', 'a1']);
  assert.deepEqual(await jobs({ command: 'analyze' }), ['a2', 'a1']);
  assert.deepEqual(await jobs({ q: 'onde lunghe' }), ['d1']);
  // The folder is not a name
  assert.deepEqual(await jobs({ q: 'films' }), []);
  const first = await reports.list({ limit: 3 });
  assert.equal(first.next, 'a2');
  assert.deepEqual(await reports.list({ limit: 3, before: first.next }).then((p) => [p.reports.map((r) => r.job), p.next]), [['a1'], null]);

  const one = await reports.get('d1');
  assert.deepEqual([one!.row.files, one!.row.code, one!.report.decision], [['Onde Lunghe S01E01.mkv', 'other.mkv'], 'DOVI_FRAMING_DIFFERS', 'refused']);
  assert.equal(await reports.get('none'), null);
  assert.equal(reportFileName('Onde Lunghe', 'dovi', { ...report('eligible'), output: { delivered: true }, finishedAt: '2026-12-04T10:00:00Z' } as DyadrrReport), 'Onde Lunghe - dovi - joined - 2026-12-04.json');
});

test('the reports the pairs already had are in the history', async () => {
  await prisma.jobReport.deleteMany();
  const pair = { uploadAId: 'a', uploadBId: 'b', fileA: '/films/Il "Faro".mkv', fileB: '/films/b.mkv' };
  const done = new Date('2026-12-02T10:00:00Z');
  await prisma.mergePair.create({ data: { ...pair, id: 'p1', status: 'MERGED', report: JSON.stringify(report('eligible')), mergeReport: JSON.stringify(report('eligible')), completedAt: done, mergedAt: done } });
  await prisma.mergePair.create({ data: { ...pair, id: 'p2', status: 'REFUSED', report: JSON.stringify(report('refused', 'NO_MATCH')), completedAt: done } });
  await prisma.mergePair.create({ data: { ...pair, id: 'p3', status: 'ERROR', report: 'cut {' } });
  for (const sql of fs.readFileSync(MIGRATION, 'utf8').split(';').filter((s) => s.includes('INSERT INTO'))) await prisma.$executeRawUnsafe(sql);
  const { reports } = await new JobReports(prisma).list({ limit: 10 });
  assert.deepEqual(reports.map((r) => [r.job, r.decision, r.code, r.dyadrr]).sort(), [
    ['analyze-p1', 'eligible', '', '0.43.0'],
    ['analyze-p2', 'refused', 'NO_MATCH', '0.43.0'],
    ['merge-p1', 'eligible', '', '0.43.0'],
  ]);
  assert.deepEqual([reports[0].files, reports[0].createdAt], [['Il "Faro".mkv', 'b.mkv'], done.toISOString()]);
});
