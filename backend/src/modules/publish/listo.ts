/** The ListO of the app (issue #234): listoService.ts with the database and the series of the plan. */
import { db } from '../../services/database.js';
import { ListoService } from './listoService.js';
import { seriesService } from './series.js';

export const listo = new ListoService(db.client, { series: async () => (await seriesService.view()).series });
