// No test reads this computer's own git config: the global file is one that does not exist, and the system one is off.
import os from 'node:os';
import path from 'node:path';

process.env.GIT_CONFIG_GLOBAL = path.join(os.tmpdir(), `coa-no-gitconfig-${process.pid}`);
process.env.GIT_CONFIG_NOSYSTEM = '1';
