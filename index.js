#!/usr/bin/env node

/**
 * Launcher: makes the tool runnable from any directory / install location.
 *
 * - Resolves everything relative to this file (not the current working dir).
 * - If dependencies are missing (e.g. the project was moved or freshly cloned),
 *   installs them into the project directory, then starts the app.
 */

import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const PROJECT_DIR = dirname(fileURLToPath(import.meta.url));

function missingDependencies() {
  const pkg = JSON.parse(readFileSync(join(PROJECT_DIR, 'package.json'), 'utf-8'));
  return Object.keys(pkg.dependencies || {}).filter(name => {
    try {
      import.meta.resolve(name);
      return false;
    } catch {
      return true;
    }
  });
}

function hasCommand(cmd) {
  try {
    execSync(`command -v ${cmd}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function installDependencies(missing) {
  const pm = hasCommand('pnpm') ? 'pnpm' : 'npm';
  console.log(`Missing dependencies: ${missing.join(', ')}`);
  console.log(`Running "${pm} install" in ${PROJECT_DIR} ...\n`);
  try {
    execSync(`${pm} install --prod`, { cwd: PROJECT_DIR, stdio: 'inherit' });
  } catch {
    console.error(`\nAutomatic install failed. Run it manually:\n  cd "${PROJECT_DIR}" && ${pm} install\n`);
    process.exit(1);
  }
}

const missing = missingDependencies();
if (missing.length > 0) {
  installDependencies(missing);
  const stillMissing = missingDependencies();
  if (stillMissing.length > 0) {
    console.error(`Still missing after install: ${stillMissing.join(', ')}`);
    process.exit(1);
  }
}

await import('./lib/app.js');
