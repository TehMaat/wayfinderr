/**
 * The screenshots of the documentation: docs/img/screenshot/en/<name>-<theme>.png.
 *
 * path: the page (or a function of the API that returns it); prepare: what to click
 * before the shot (a dialog open...). theme: dark (default) or light.
 * A new page or dialog in the UI gets its shot here, and its place in the docs.
 */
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
    // A version to choose: the rip says Extended, bookrr Theatrical
    name: 'release-version',
    path: async (api) => {
      const { uploads } = await api('/api/uploads?limit=50');
      const upload = uploads.find((u) => u.filename.startsWith('Codice Aurora'));
      return `/uploads/${upload.id}`;
    },
    prepare: async (page) => {
      await page.getByRole('button', { name: /^Rename/ }).first().click();
      await page.getByRole('dialog').waitFor();
      await page.getByText('The version is not the same everywhere').waitFor();
      await page.waitForTimeout(600);
    },
  },
  { name: 'servers', path: '/servers' },
  {
    name: 'server-dialog',
    path: '/servers',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Add server' }).first().click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'rips', path: '/rips' },
  {
    name: 'rip-choose',
    path: '/rips',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Choose…' }).first().click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'clients', path: '/clients' },
  { name: 'merge', path: '/merge' },
  { name: 'merge-refused', path: '/merge?tab=refused' },
  { name: 'merge-merged', path: '/merge?tab=merged' },
  {
    // Two rips of one film paired: the names they get, so that the merged file has the usual one (issue #112)
    name: 'merge-pair',
    path: '/merge',
    prepare: async (page) => {
      await page.getByRole('button', { name: /^Pair files/ }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByRole('button', { name: /Le Vele di Corallo \(1994\)\.mkv/ }).first().click();
      await dialog.getByRole('button', { name: /Le Vele di Corallo \(1994\) \(2\)\.mkv/ }).first().click();
      await dialog.getByLabel(/^New name of /).first().waitFor();
      await page.waitForTimeout(600);
    },
  },
  {
    // The Choices dialog, with the (i) of a value open: what it does
    name: 'merge-choices',
    path: '/merge',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Choices' }).first().click();
      await page.getByRole('dialog').waitFor();
      await page.getByRole('radiogroup', { name: 'Italian audio over a different intro or ending' }).waitFor();
      // Opened as a tap or Enter does: the mouse leaves before the shot
      await page.getByRole('button', { name: 'What “Leave it out” does' }).focus();
      await page.keyboard.press('Enter');
      await page.getByRole('dialog').getByText('the Italian track is silent').waitFor();
      await page.waitForTimeout(400);
    },
  },
  { name: 'login', path: '/', signedOut: true },
];
