/**
 * The screenshots of the documentation: docs/img/screenshot/<lang>/<name>-<theme>.png.
 *
 * path: the page (or a function of the API that returns it); prepare: what to click
 * before the shot (a dialog open...), with tx() giving a text of the interface in the language
 * of the shot. theme: dark (default) or light. route: answers some of the page's requests itself
 * (see fixtures.mjs). user: whose session (default demo, the administrator; the others in run.mjs).
 * A new page or dialog in the UI gets its shot here, and its place in the docs.
 */

import { commonBoundsRoute, composeRoute, creditsByHandRoute, foldersRoute, framesRoute, markCreditsRoute, rippingAgainRoute, savedMarksRefusedRoute, savedMarksRoute, twinRoute, unrecognizedEndingRoute, unusedMarksRoute, withDiscDv, withDv5, withJoins, withLocalRelease, withReports, withWebFilm } from './fixtures.mjs';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A text that starts with the given one (a button whose label goes on, e.g. "Rename…"). */
const startsWith = (text) => new RegExp(`^${esc(text.replace(/…$/, ''))}`);

export const shots = [
  { name: 'dashboard', path: '/' },
  { name: 'dashboard', path: '/', theme: 'light' },
  { name: 'uploads', path: '/uploads' },
  {
    name: 'upload-details',
    path: async (api) => {
      const { uploads } = await api('/api/uploads?limit=50');
      const upload = uploads.find((u) => u.filename.startsWith('Orbita Silenziosa'));
      return `/uploads/${upload.id}`;
    },
  },
  {
    // A version to choose: the rip says Extended, the Plan Theatrical
    name: 'release-version',
    path: async (api) => {
      const { uploads } = await api('/api/uploads?limit=50');
      const upload = uploads.find((u) => u.filename.startsWith('Codice Aurora'));
      return `/uploads/${upload.id}`;
    },
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: startsWith(tx('Rename')) }).first().click();
      await page.getByRole('dialog').waitFor();
      await page.getByText(tx('The version is not the same everywhere:').replace(/:$/, '')).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // A clip of a held file, to look at before the merge (issue #142): its last minutes
    name: 'download-clip',
    path: async (api) => {
      const { uploads } = await api('/api/uploads?limit=50');
      const upload = uploads.find((u) => u.filename.startsWith('Notte sul Lago Ferro (1998) 2160p'));
      return `/uploads/${upload.id}`;
    },
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Download') }).first().click();
      await page.getByRole('menuitem', { name: tx('A clip…') }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel(tx('Which part')).selectOption('end');
      await page.waitForTimeout(600);
    },
  },
  { name: 'servers', path: '/servers' },
  {
    name: 'server-dialog',
    path: '/servers',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Add server') }).first().click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'rips', path: '/rips' },
  {
    name: 'rip-choose',
    path: '/rips',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Choose…') }).first().click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // Rip again with another title, film or version (issue #189)
    name: 'rip-again',
    path: '/rips',
    prepare: async (page, tx) => {
      await page.locator('tr').filter({ hasText: 'Codice Aurora' }).first().getByRole('button', { name: tx('Actions') }).click();
      await page.getByRole('menuitem', { name: tx('Rip again…') }).click();
      await page.getByRole('dialog').getByText(tx('Rip the film again')).waitFor();
      await page.waitForTimeout(400);
    },
  },
  // The missing films of the publishing module (issue #205)
  {
    name: 'publish-missing',
    path: '/publish/missing?tab=sagas',
    prepare: async (page) => {
      await page.getByRole('button', { name: /Starfall: Ashfall/ }).first().click();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'publish-missing',
    path: '/publish/missing?tab=sagas',
    theme: 'light',
    prepare: async (page) => {
      await page.getByRole('button', { name: /Starfall: Ashfall/ }).first().click();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'publish-missing-series',
    path: '/publish/missing?tab=series',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('By quality') }).click();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'publish-minimum-quality',
    path: '/publish/missing?tab=sagas',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Minimum quality'), exact: true }).click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    name: 'publish-banned-groups',
    path: '/publish/missing?tab=sagas',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Banned groups'), exact: true }).click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // A list read before following it: films or series (issue #229)
    name: 'publish-lists',
    path: '/publish/missing?tab=lists',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Lists'), exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel(tx('Link of the list')).fill('https://mdblist.com/lists/demo/night-shift');
      await dialog.getByRole('button', { name: tx('Read'), exact: true }).click();
      await dialog.getByText(tx('Follow it as')).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // A collection of 268 films: a grid of squares instead of the bar (issue #230)
    name: 'publish-missing-collection',
    path: '/publish/missing?tab=lists',
    prepare: async (page) => {
      await page.getByRole('button', { name: /Rex Calder/ }).first().click();
      await page.waitForTimeout(400);
    },
  },
  {
    // A series uploaded one episode at a time (issue #252): the season in part opened on its torrents
    name: 'publish-missing-episodes',
    path: '/publish/missing?tab=series',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: /The Tin Orchard/ }).first().click();
      await page.getByRole('button', { name: startsWith(tx('Some episodes only')) }).click();
      await page.getByRole('list', { name: tx('On the tracker') }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The series half of the page, on a list of series (issue #229), a series opened on its torrents: one accepted per season (issue #266)
    name: 'publish-missing-series-lists',
    path: '/publish/missing?tab=series-lists',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: /Slow-burn thrillers/ }).first().click();
      await page.locator('li[id^=part-]', { hasText: 'Saltmarsh' }).getByRole('button').first().click();
      await page.getByRole('list', { name: tx('On the tracker') }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The Settings page (issue #223), on its Publishing tab
    name: 'publish-settings',
    path: '/settings?tab=publish',
    prepare: async (page, tx) => {
      await page.getByLabel(tx('Tracker address')).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // The ladders of the qualities (issue #219), on the Publishing tab of the Settings page
    name: 'settings-quality-ladders',
    path: '/settings?tab=publish',
    prepare: async (page, tx) => {
      const section = page.getByRole('heading', { name: tx('Ladders of the qualities') });
      await section.waitFor();
      await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(600);
    },
  },
  {
    // The webhook called for each film added to the plan (issue #218)
    name: 'publish-settings-webhook',
    path: '/settings?tab=webhook',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Try it') }).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // ListO's address (issue #234)
    name: 'settings-listo',
    path: '/settings?tab=listo',
    prepare: async (page, tx) => {
      await page.getByLabel(tx('ListO address')).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // The user's own list on ListO, from the account menu (issue #234)
    name: 'account-listo',
    path: '/',
    user: 'laboratorio',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: 'laboratorio' }).click();
      await page.getByRole('menuitem', { name: tx('ListO') }).click();
      await page.getByRole('button', { name: tx('Send the whole plan') }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The films the user uploaded that exist in a better version (issue #206)
    name: 'publish-improve',
    path: '/publish/missing?tab=improve',
    prepare: async (page, tx) => {
      await page.getByText(tx('Your films in a better version')).waitFor();
      await page.waitForTimeout(400);
    },
  },
  // The release plan (issue #206)
  { name: 'publish-plan', path: '/publish/plan' },
  { name: 'publish-plan', path: '/publish/plan', theme: 'light' },
  // A finished film ripped and uploaded here: links to its rip and its upload (issue #212)
  { name: 'publish-plan-done', path: '/publish/plan?tab=done' },
  {
    name: 'publish-plan-add',
    path: '/publish/plan',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Add film…') }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(tx('The film')).fill('900901');
      await dialog.getByText('Lantern Bay', { exact: false }).first().waitFor();
      await dialog.getByLabel(tx('Note')).fill('Italian audio from the 2011 DVD');
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'publish-plan-send',
    path: '/publish/plan',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('More') }).first().click();
      await page.getByRole('menuitem', { name: tx('Send to a client again…') }).click();
      await page.getByRole('dialog').getByText('Host B').waitFor();
      await page.getByRole('button', { name: tx('Advanced') }).click();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'publish-plan-full-disc',
    path: '/publish/plan',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Full Disc'), exact: true }).nth(1).click();
      await page.getByRole('dialog').getByText('Iron.Tide.Low.Water.2019.BD50.1080p.AVC-EXAMPLE').waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'publish-plan-version',
    path: '/publish/plan',
    prepare: async (page) => {
      await page.getByRole('button', { name: "Director's Cut?" }).click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(400);
    },
  },
  // The WEB-DL films (issue #237): one whose file looks like a disc, one whose service is asked, the settings
  { name: 'upload-web-film', path: '/uploads/web-1', route: withWebFilm('web-1'), viewport: { width: 1440, height: 1000 } },
  {
    name: 'release-web-film',
    path: '/uploads/web-2',
    route: withWebFilm('web-2'),
    prepare: async (page, tx) => {
      // A name to confirm: the dialog opens on its own
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(tx('Service')).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    name: 'settings-films',
    path: '/settings?tab=films',
    viewport: { width: 1440, height: 1200 },
    prepare: async (page, tx) => {
      await page.getByLabel(tx('Try it with a file name')).fill('Il Faro Spento_2021.Amazon.mkv');
      await page.getByText('Amazon → AMZN').waitFor();
      await page.waitForTimeout(400);
    },
  },
  // The series of the plan (issues #243 and #244): found, followed season by season or in packs, added
  { name: 'publish-plan-series', path: '/publish/plan?tab=series', viewport: { width: 1440, height: 1240 } },
  // Two versions joined for Dolby Vision 8.1, of the episodes and of a film (issue #238)
  { name: 'publish-plan-series-dv', path: '/publish/plan?tab=series', viewport: { width: 1440, height: 760 }, route: withJoins },
  { name: 'publish-plan-dv', path: '/publish/plan', viewport: { width: 1440, height: 620 }, route: withJoins },
  // In Dolby Vision profile 5, what to do with a film and with a season (issue #286)
  { name: 'upload-dv5', path: '/uploads/web-4', route: withDv5, viewport: { width: 1440, height: 760 } },
  { name: 'publish-plan-series-dv5', path: '/publish/plan?tab=series', viewport: { width: 1440, height: 560 }, route: withDv5 },
  // The upload of a season pack: its files together (issue #244)
  {
    name: 'upload-pack',
    path: '/publish/plan?tab=series',
    viewport: { width: 1440, height: 1240 },
    prepare: async (page, tx) => {
      await page.getByRole('link', { name: tx('Open the upload') }).click();
      await page.getByText(tx('Files of the pack')).waitFor();
      await page.waitForTimeout(1000);
    },
  },
  {
    // How a series goes, and one season of it that does otherwise (issue #244)
    name: 'publish-plan-series-change',
    path: '/publish/plan?tab=series',
    viewport: { width: 1440, height: 1260 },
    prepare: async (page, tx) => {
      const card = page.locator('div', { hasText: tx('The pack waits') }).filter({ has: page.getByRole('button', { name: tx('Actions') }) }).last();
      await card.getByRole('button', { name: tx('Actions') }).click();
      await page.getByRole('menuitem', { name: tx('Change how it goes…') }).click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'publish-plan-series-add',
    path: '/publish/plan?tab=series',
    viewport: { width: 1440, height: 1040 },
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Add to the plan…') }).click();
      await page.getByRole('dialog').getByText('Il Faro Spento').waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'settings-series',
    path: '/settings?tab=series',
    viewport: { width: 1440, height: 1340 },
    prepare: async (page, tx) => {
      await page.getByLabel(tx('Try it with a file name')).fill('La Costa Lunga_S02E03_Il molo.Netflix.mkv');
      await page.getByText('S02E03 · Il molo').waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'clients', path: '/clients' },
  {
    // The client the films are released with on this machine, with ITTUP (issue #285)
    name: 'client-local-release',
    path: '/clients',
    viewport: { width: 1440, height: 1500 },
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Client actions') }).first().click();
      await page.getByRole('menuitem', { name: tx('Edit') }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.locator('select[name=localVia]').scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
    },
  },
  // Released on this machine: on the tracker, but not seeding
  { name: 'upload-local-release', path: '/uploads/local-1', route: withLocalRelease, viewport: { width: 1440, height: 1100 } },
  {
    // A client of another machine, only searched for twins (issue #85)
    name: 'client-search-only',
    path: '/clients',
    viewport: { width: 1440, height: 1720 },
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Client actions') }).nth(1).click();
      await page.getByRole('menuitem', { name: tx('Edit') }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByText(tx('Fetch the twin'), { exact: true }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'merge', path: '/merge' },
  {
    // The twin of a held file on another machine, fetched into the watch folder (issue #85)
    name: 'merge-fetch-twin',
    path: '/merge',
    route: twinRoute,
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Fetch twin…') }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByRole('button', { name: tx('Fetch'), exact: true }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'merge-refused', path: '/merge?tab=refused' },
  {
    // A held file ripped again: its pair stopped until the new file is here, the rip at work (issue #184)
    name: 'merge-ripping-again',
    path: '/merge?tab=refused',
    route: rippingAgainRoute,
    prepare: async (page, tx) => {
      await page.getByText(tx('Being ripped again')).first().waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'merge-merged', path: '/merge?tab=merged' },
  // The Dolby Vision of a WEB-DL into the UHD of a disc (issue #272): the two files chosen, a join, one refused, and the plan
  {
    name: 'merge-disc-dv-pick',
    path: '/merge',
    viewport: { width: 1440, height: 860 },
    route: withDiscDv,
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Dolby Vision from a WEB-DL…') }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByText('Il Molo Sud (2019).mkv').click();
      await dialog.getByText('Il Molo Sud_2019.Netflix.mkv').click();
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'merge-disc-dv',
    path: '/merge',
    viewport: { width: 1440, height: 560 },
    route: withDiscDv,
    prepare: async (page, tx) => {
      await page.getByText(tx('Video and tracks')).first().scrollIntoViewIfNeeded();
      await page.getByText('Il Faro Spento (2021)', { exact: true }).evaluate((el) => el.closest('section').scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'merge-disc-dv-refused',
    path: '/merge?tab=refused',
    viewport: { width: 1440, height: 560 },
    route: withDiscDv,
    prepare: async (page) => {
      await page.getByText('La Baia Sommersa (2020)', { exact: true }).evaluate((el) => el.closest('section').scrollIntoView({ block: 'end' }));
      await page.waitForTimeout(400);
    },
  },
  { name: 'publish-plan-disc-dv', path: '/publish/plan', viewport: { width: 1440, height: 1120 }, route: withDiscDv },
  // The history of the reports, and the one of a join for Dolby Vision 8.1 (issue #271)
  { name: 'merge-reports', path: '/merge/reports', viewport: { width: 1440, height: 620 }, route: withReports },
  { name: 'merge-report-dovi', path: '/merge/reports/r1', viewport: { width: 1440, height: 980 }, route: withReports },
  {
    // The two files of a merged pair, kept after the merge: which ones to delete (issue #144)
    name: 'merge-delete-files',
    path: '/merge?tab=merged',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Delete files…') }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('checkbox').first().waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // A merged pair analyzed and merged again, its two files kept (issue #173)
    name: 'merge-again',
    path: '/merge?tab=merged',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Analyze and merge again') }).first().click();
      await page.getByRole('dialog').getByText(tx('Analyze the merged pair again?')).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // Two rips of one film paired: the names they get, so that the merged file has the usual one (issue #112)
    name: 'merge-pair',
    path: '/merge',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: startsWith(tx('Pair files…')) }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByRole('button', { name: /Le Vele di Corallo \(1994\)\.mkv/ }).first().click();
      await dialog.getByRole('button', { name: /Le Vele di Corallo \(1994\) \(2\)\.mkv/ }).first().click();
      await dialog.getByLabel(startsWith(tx('New name of {name}').split('{name}')[0])).first().waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // The merge choices on the Settings page (issue #223), with the (i) of a value open: what it does
    name: 'merge-choices',
    path: '/settings?tab=merge',
    prepare: async (page, tx) => {
      await page.getByRole('radiogroup', { name: tx('Italian audio over a different intro or ending') }).waitFor();
      // Opened as a tap or Enter does: the mouse leaves before the shot
      const what = tx('What “{label}” does').replace('{label}', tx('Leave it out'));
      await page.getByRole('button', { name: what }).focus();
      await page.keyboard.press('Enter');
      await page.getByText(tx('Where the two files differ (logos, credits), the Italian track is silent.')).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The keys of the rips, with MakeMKV on a Windows PC (issue #198), and the exclusions (issue #223)
    name: 'settings-rips',
    path: '/settings?tab=rips',
    prepare: async (page, tx) => {
      await page.getByLabel(tx('MakeMKV key')).waitFor();
      await page.getByRole('heading', { name: tx('Rip exclusions') }).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // Where the films go, and ITTUP (issue #285)
    name: 'settings-release',
    path: '/settings?tab=release',
    viewport: { width: 1440, height: 1560 },
    prepare: async (page, tx) => {
      await page.getByRole('heading', { name: tx('Where the films go') }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // Where the folders are in the one mounted for everything (issue #284)
    name: 'settings-folders',
    path: '/settings?tab=folders',
    route: foldersRoute,
    prepare: async (page, tx) => {
      await page.getByRole('heading', { name: tx('Folders'), exact: true }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The variables set only in the compose, read only (issue #224)
    name: 'settings-compose',
    path: '/settings?tab=compose',
    route: composeRoute,
    viewport: { width: 1440, height: 1100 },
    prepare: async (page, tx) => {
      await page.getByRole('heading', { name: tx('Variables of the compose') }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // A pair whose offset comes from the video (issue #138): the merge at the video's offset still to confirm
    name: 'merge-video-offset',
    path: '/merge',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Merge…') }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('radiogroup', { name: tx('Merge at the offset of the video') }).waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // The tracks of the merged file (issue #253): two added from the Italian file, one left out of the better video
    name: 'merge-tracks',
    path: '/merge',
    viewport: { width: 1440, height: 1000 },
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Merge…') }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: tx('Tracks') }).click();
      const [video, italian] = [dialog.getByRole('group').nth(0), dialog.getByRole('group').nth(1)];
      await video.getByRole('checkbox').nth(1).click();
      await italian.getByRole('checkbox').nth(1).click();
      await italian.getByRole('checkbox').nth(5).click();
      await dialog.getByRole('button', { name: tx('Tracks') }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(600);
    },
  },
  {
    // Its report: where the offset comes from, and what the video check found
    name: 'merge-video-report',
    path: '/merge/pairs/demo-video-offset/report',
    prepare: async (page, tx) => {
      const label = page.getByText(tx('Video check'), { exact: true }).first();
      await label.waitFor();
      await label.scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, -260));
      await page.waitForTimeout(400);
    },
  },
  {
    // The points behind the warnings of a report, with their times (issue #148)
    name: 'report-spots',
    path: '/merge/pairs/demo-video-offset/report#warnings',
    prepare: async (page) => {
      const warnings = page.locator('#warnings');
      await warnings.waitFor();
      await warnings.getByRole('button', { name: /^0:41:26/ }).waitFor();
      await warnings.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await page.waitForTimeout(400);
    },
  },
  {
    // A point seen in both files (issue #153) and downloaded from both (issue #148)
    name: 'report-clips',
    path: '/merge/pairs/demo-video-offset/report#warnings',
    viewport: { width: 1440, height: 1200 },
    route: framesRoute,
    prepare: async (page, tx) => {
      const warnings = page.locator('#warnings');
      await warnings.waitFor();
      await warnings.scrollIntoViewIfNeeded();
      await warnings.getByRole('button', { name: /^0:41:26/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByRole('button', { name: tx('Download both') }).waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] img')].every((img) => img.complete && img.naturalWidth > 0));
      await page.waitForTimeout(600);
    },
  },
  {
    // A point of a merged pair downloaded from the merged file, its two files deleted (issue #149)
    name: 'report-merged-clips',
    path: '/merge/pairs/demo-merged/report#warnings',
    viewport: { width: 1440, height: 1200 },
    route: framesRoute,
    prepare: async (page, tx) => {
      const warnings = page.locator('#warnings');
      await warnings.waitFor();
      await warnings.scrollIntoViewIfNeeded();
      await warnings.getByRole('button', { name: /^0:41:26/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByRole('button', { name: tx('Download the merged file') }).waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] img')].every((img) => img.complete && img.naturalWidth > 0));
      await page.waitForTimeout(600);
    },
  },
  {
    // The end of the film: where the Italian stops and where the end credits start, with frames (issue #152)
    name: 'report-ending',
    path: '/merge/pairs/demo-ending/report#ending',
    viewport: { width: 1440, height: 1200 },
    route: framesRoute,
    prepare: async (page) => {
      const ending = page.locator('#ending');
      await ending.waitFor();
      await ending.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForFunction(() => [...document.querySelectorAll('#ending img')].every((img) => img.complete && img.naturalWidth > 0));
      await page.waitForTimeout(600);
    },
  },
  {
    // The end credits not recognized: the frames at Dyadrr's signals (#161)
    name: 'report-ending-unrecognized',
    path: '/merge/pairs/demo-ending/report#ending',
    viewport: { width: 1440, height: 1200 },
    route: unrecognizedEndingRoute,
    prepare: async (page) => {
      const ending = page.locator('#ending');
      await ending.waitFor();
      await ending.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForFunction(() => [...document.querySelectorAll('#ending img')].every((img) => img.complete && img.naturalWidth > 0));
      await page.waitForTimeout(600);
    },
  },
  {
    // The timeline of the better video, opened: a frame every 5 minutes, the whole film with the points of the report (#163)
    name: 'report-timeline',
    path: '/merge/pairs/demo-ending/report#timeline',
    viewport: { width: 1440, height: 1200 },
    route: framesRoute,
    prepare: async (page) => {
      const section = page.locator('#timeline');
      await section.waitFor();
      await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await section.locator('button').first().click();
      // The third step: 5 minutes
      await section.locator('button').nth(2).click();
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll('#timeline img')];
        return imgs.length >= 25 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      }, null, { timeout: 120_000 });
      await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(600);
    },
  },
  {
    // The start of the end credits marked by hand: the frames every 5 s around a flag (#164)
    name: 'report-credits-start',
    path: '/merge/pairs/demo-ending/report#ending',
    viewport: { width: 1440, height: 1200 },
    route: markCreditsRoute,
    prepare: async (page) => {
      const ending = page.locator('#ending');
      await ending.waitFor();
      // The flag under the frame at the chapters (1:56:30)
      await ending.locator('figcaption button').first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll('[role=dialog] img')];
        return imgs.length >= 12 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      }, null, { timeout: 120_000 });
      // The first frame of the credits, at 1:56:45
      await dialog.locator('button[aria-pressed]').nth(9).click();
      await page.waitForTimeout(600);
    },
  },
  {
    // The ending checked from the start marked by hand (#164)
    name: 'report-ending-by-hand',
    path: '/merge/pairs/demo-ending/report#ending',
    viewport: { width: 1440, height: 1200 },
    route: creditsByHandRoute,
    prepare: async (page) => {
      const ending = page.locator('#ending');
      await ending.waitFor();
      await ending.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForFunction(() => [...document.querySelectorAll('#ending img')].every((img) => img.complete && img.naturalWidth > 0));
      await page.waitForTimeout(600);
    },
  },
  {
    // Where the film in common ends, marked by hand from a flag of the timeline: the frames every 5 s around it (#168)
    name: 'report-common-bounds',
    path: '/merge/pairs/demo-ending/report#timeline',
    viewport: { width: 1440, height: 1200 },
    route: commonBoundsRoute,
    prepare: async (page) => {
      const section = page.locator('#timeline');
      await section.waitFor();
      await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await section.locator('button').first().click();
      // The third step: 5 minutes; the flag under the frame at 1:50:00
      await section.locator('button').nth(2).click();
      await section.locator('figcaption button').nth(22).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.locator('[role=group] button').nth(1).click();
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll('[role=dialog] img')];
        return imgs.length >= 12 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      }, null, { timeout: 120_000 });
      // The last frame where the two files show the same film, at 1:50:30
      await dialog.locator('.grid button').nth(12).click();
      await page.waitForTimeout(600);
    },
  },
  {
    // A refused pair: the start of the end credits given to the analysis, which stopped before it,
    // and the end of the film in common saved since, both on the timeline (#201)
    name: 'report-timeline-saved-marks',
    path: '/merge/pairs/demo-ending/report#timeline',
    viewport: { width: 1440, height: 1200 },
    route: unusedMarksRoute,
    prepare: async (page) => {
      const section = page.locator('#timeline');
      await section.waitFor();
      await section.locator('button').first().click();
      // The third step: 5 minutes
      await section.locator('button').nth(2).click();
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll('#timeline img')];
        return imgs.length >= 25 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      }, null, { timeout: 120_000 });
      await section.locator('figure').nth(22).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(600);
    },
  },
  {
    // Points marked by hand, saved on an eligible pair and not analyzed yet: the merge checks them (#175)
    name: 'report-saved-marks',
    path: '/merge/pairs/demo-video-offset/report',
    route: savedMarksRoute,
    prepare: async (page, tx) => {
      await page.getByText(tx('Points marked by hand, not analyzed yet')).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The same on a refused pair: saved without an analysis, analyzed again only by hand (#194)
    name: 'report-saved-marks-refused',
    path: '/merge/pairs/demo-ending/report',
    route: savedMarksRefusedRoute,
    prepare: async (page, tx) => {
      await page.getByText(tx('Points marked by hand, not analyzed yet')).waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'login', path: '/', signedOut: true },
  // Users and access (issue #183)
  { name: 'users', path: '/users' },
  {
    name: 'user-add',
    path: '/users',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: tx('Add user') }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel(tx('Username')).fill('cucina');
      await dialog.getByLabel(tx('First password')).fill('primo-accesso-42');
      await page.waitForTimeout(400);
    },
  },
  { name: 'access', path: '/access' },
  {
    // Sign-in with OIDC (issue #185): the provider's settings and the redirect URI to give it
    name: 'access-oidc',
    path: '/access',
    prepare: async (page, tx) => {
      await page.getByText(tx('Sign-in with OIDC'), { exact: true }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(400);
    },
  },
  // A user created by an admin, at their first login (user: the session of that user)
  { name: 'new-password', path: '/', user: 'ospite' },
  {
    // Sign-in with OIDC (issue #185): a user not linked yet, the account menu open
    name: 'account-oidc',
    path: '/',
    user: 'laboratorio',
    prepare: async (page, tx) => {
      await page.getByRole('button', { name: 'laboratorio' }).click();
      await page.getByRole('menuitem', { name: startsWith(tx('Link to {providerName}').replace('{providerName}', 'Authentik')) }).waitFor();
      await page.waitForTimeout(400);
    },
  },
];
