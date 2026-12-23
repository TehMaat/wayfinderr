/** The joins for Dolby Vision 8.1 in the app (issue #238): with the database and the Dyadrr container. */
import { config } from '../../config/index.js';
import { db } from '../../services/database.js';
import { logs } from '../../services/logs/index.js';
import { dyadrr } from '../../services/merge/index.js';
import { DoviJoins } from './doviJoins.js';

export const doviJoins = new DoviJoins(
  db.client,
  dyadrr,
  () => (config.MERGE.ENABLED ? '' : 'Dyadrr is off: turn it on with MERGE_ENABLED'),
  (meta) => logs.keepDyadrrJob(meta)
);
