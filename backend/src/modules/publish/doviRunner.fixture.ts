/** The Dyadrr container of the tests (issue #238): a jobs folder, with the runner played by hand. */
import fs from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { DyadrrJobs } from '../../services/merge/jobs.js';
import { DoviJoins } from './doviJoins.js';

export class FakeRunner {
  readonly joins: DoviJoins;
  readonly kept: { job: string; decision: string; code: string | null; report: boolean }[] = [];
  problem = '';
  readonly dir: string;

  constructor(prisma: PrismaClient, root: string, folder: string) {
    this.dir = fs.mkdtempSync(path.join(root, 'jobs-'));
    this.joins = new DoviJoins(prisma, new DyadrrJobs(this.dir, [{ name: 'series', dir: folder }]), () => this.problem, async ({ job, decision, code }, report) => void this.kept.push({ job, decision, code, report: report !== null }));
    this.folder = folder;
  }
  private folder: string;

  /** The jobs that wait, as their lines. */
  jobs(): string[][] {
    return this.ids('job').map((id) => this.lines(id, 'job'));
  }

  private ids(ext: string) {
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.endsWith(`.${ext}`) && !f.startsWith('.'))
      .map((f) => f.slice(0, -ext.length - 1));
  }

  private lines(id: string, ext: string) {
    return fs.readFileSync(path.join(this.dir, `${id}.${ext}`), 'utf8').trim().split('\n');
  }

  /** Takes the job that waits and says how far it is. */
  async start(events: object[] = []) {
    const [id] = this.ids('job');
    fs.renameSync(path.join(this.dir, `${id}.job`), path.join(this.dir, `${id}.run`));
    fs.writeFileSync(path.join(this.dir, `${id}.log`), events.map((e) => JSON.stringify(e)).join('\n'));
    await this.joins.poll();
  }

  /** Ends the job: joined (the file is written) or not, with the report. */
  async end(report: { decision: string; reasons?: object[]; warnings?: object[]; dyadrr?: string }, exitCode = report.decision === 'eligible' ? 0 : 20) {
    if (this.ids('job').length) await this.start();
    const [id] = this.ids('run');
    const output = this.lines(id, 'run').find((l) => l.startsWith('output='))!.slice('output=series/'.length);
    if (report.decision === 'eligible') fs.writeFileSync(path.join(this.folder, output), 'joined');
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify({ format: 1, dyadrr: '0.42.2', mode: 'dovi', reasons: [], warnings: [], ...report }));
    fs.writeFileSync(path.join(this.dir, `${id}.exit`), String(exitCode));
    await this.joins.poll();
    return output;
  }

  cancelled(): boolean {
    return this.ids('cancel').length > 0;
  }

  left(): string[] {
    return fs.readdirSync(this.dir);
  }
}
