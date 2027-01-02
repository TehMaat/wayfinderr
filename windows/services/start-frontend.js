'use strict';

// The web interface as a Windows service (issue #199): Next.js looks for its build in the working folder.

const path = require('node:path');

const frontend = path.join(__dirname, '..', 'frontend');
process.chdir(frontend);
require(path.join(frontend, 'server.js'));
