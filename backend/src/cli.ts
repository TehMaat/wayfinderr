import { db } from './services/database.js';
import { publicUser, randomPassword, resetAccount, resetPassword, unlinkOidc } from './services/auth.js';
import { ACCESS_FIELDS, getAccessSettings, readAccessSettings, saveAccessSettings } from './services/accessSettings.js';

/**
 * Maintenance commands, run inside the backend container:
 *   docker compose exec wayfinderr-backend node dist/cli.js <command> [username]
 *
 * The way back in when nobody can sign in (issue #183): a forgotten password, a
 * disabled user, no administrator left.
 */

const userNamed = async (username: string | undefined) => {
  if (!username) throw new UsageError('Give the username');
  const user = await db.getUserByName(username);
  if (!user) throw new UsageError(`No user named ${username}: see user-list`);
  return user;
};

class UsageError extends Error {}

const date = (value: Date | null) => (value ? value.toISOString().replace('T', ' ').slice(0, 16) : '-');

const commands: Record<string, { args?: string; help: string; run: (arg?: string) => Promise<void> }> = {
  'reset-auth': {
    help: 'Delete every user and the access settings saved in the GUI: open Wayfinderr and create the administrator again',
    run: async () => {
      await resetAccount();
      console.log('Every user deleted, every session and API key stopped, access settings saved in the GUI deleted.');
      console.log('Open Wayfinderr, then copy the setup code for the new administrator from the backend log');
      console.log('(docker compose logs wayfinderr-backend).');
    },
  },
  'user-list': {
    help: 'List the users: role, state, last login',
    run: async () => {
      const users = (await db.getUsers()).map(publicUser);
      if (!users.length) {
        console.log('No users yet: open Wayfinderr and create the administrator with the setup code.');
        return;
      }
      const width = Math.max(8, ...users.map((u) => u.username.length));
      console.log(`${'USERNAME'.padEnd(width)}  ROLE   STATE      LAST LOGIN`);
      for (const user of users) {
        const state = user.disabled ? 'disabled' : user.mustChangePassword ? 'new pass.' : 'active';
        console.log(`${user.username.padEnd(width)}  ${user.role.padEnd(5)}  ${state.padEnd(9)}  ${date(user.lastLoginAt)}`);
      }
    },
  },
  'user-password': {
    args: '<username>',
    help: 'Give the user a new random password, to be changed at the next login; their sessions end',
    run: async (username) => {
      const user = await userNamed(username);
      const password = randomPassword();
      await resetPassword(user.id, password);
      console.log(`New password for ${user.username}: ${password}`);
      console.log('They choose a password of their own at the next login.');
    },
  },
  'user-enable': {
    args: '<username>',
    help: 'Enable a disabled user',
    run: async (username) => {
      const user = await userNamed(username);
      await db.updateUser(user.id, { disabled: false });
      console.log(`${user.username} is enabled.`);
    },
  },
  'user-admin': {
    args: '<username>',
    help: 'Make the user an administrator (and enable them)',
    run: async (username) => {
      const user = await userNamed(username);
      await db.updateUser(user.id, { role: 'ADMIN', disabled: false });
      console.log(`${user.username} is an administrator.`);
    },
  },
  'oidc-unlink': {
    args: '<username>',
    help: 'Unlink the OIDC identity of the user: they sign in with the password only',
    run: async (username) => {
      const user = await userNamed(username);
      await unlinkOidc(user.id);
      console.log(`${user.username} has no OIDC identity linked now.`);
    },
  },
  'oidc-off': {
    help: 'Turn off sign-in with OIDC (set on the Access page); the password always works',
    run: async () => {
      const enabled = (await readAccessSettings()).oidcEnabled;
      if (enabled.source === 'env') {
        console.log(`OIDC is set in compose (${enabled.env}=${enabled.value}): change it in .env and restart the backend.`);
        if (enabled.value === 'true') process.exitCode = 1;
        return;
      }
      await saveAccessSettings({ oidcEnabled: false });
      console.log('Sign-in with OIDC is off: users sign in with their password.');
    },
  },
  'auth-status': {
    help: 'Show the users and the access settings, with where each setting comes from',
    run: async () => {
      const users = await db.getUsers();
      const admins = users.filter((u) => u.role === 'ADMIN' && !u.disabled).length;
      console.log(`Users: ${users.length} (${admins} active administrator${admins === 1 ? '' : 's'}, ${users.filter((u) => u.disabled).length} disabled)`);
      const settings = await getAccessSettings();
      for (const name of ACCESS_FIELDS) {
        const { value, source, env, isSet } = settings[name];
        const from = source === 'env' ? `compose (${env}): change it there` : source === 'gui' ? 'the GUI (Access page)' : 'default';
        const shown = isSet === undefined ? value || '(empty)' : isSet ? '(set)' : '(not set)';
        console.log(`${env.padEnd(20)} ${shown.padEnd(14)} from ${from}`);
      }
      const linked = users.filter((u) => u.oidcSubject).length;
      console.log(`OIDC identities linked: ${linked} of ${users.length} users`);
      if (!users.length) console.log('No users: open Wayfinderr and create the administrator with the setup code.');
      else if (!admins) console.log('No active administrator: run user-admin <username>.');
    },
  },
};

const main = async () => {
  const command = commands[process.argv[2] ?? ''];
  if (!command) {
    console.log('Usage: node dist/cli.js <command> [username]\n');
    for (const [name, { args, help }] of Object.entries(commands)) {
      console.log(`  ${`${name} ${args ?? ''}`.padEnd(26)} ${help}`);
    }
    process.exitCode = 1;
    return;
  }
  try {
    await command.run(process.argv[3]);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.disconnect();
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
