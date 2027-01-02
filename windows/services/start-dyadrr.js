'use strict';

// Dyadrr's job runner as a Windows service (issue #199): the one folder of the films is DATA_DIR of
// Wayfinderr's .env, and the jobs are where the backend writes them. The other settings are not passed on.

const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

const { DATA_DIR } = parseEnv(fs.readFileSync(path.join(process.cwd(), '.env'), 'utf8'));
if (!DATA_DIR) throw new Error('DATA_DIR is missing from .env');
process.env.DYADRR_JOBS_DIR = path.join(DATA_DIR, '.wayfinderr', 'dyadrr', 'jobs');
process.argv.push('--data', path.resolve(DATA_DIR));
require(path.join(__dirname, '..', 'dyadrr', 'dist', 'runner-bin.js'));
