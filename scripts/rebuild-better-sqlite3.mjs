// Fetch the Electron-ABI prebuilt better-sqlite3 binary.
// `npm install` builds/loads the module for the system Node ABI, which
// Electron cannot load. better-sqlite3 publishes prebuilds per Electron
// NODE_MODULE_VERSION, so we download that instead of compiling.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const electronPkg = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8'));
const target = electronPkg.version;
const binJs = join(root, 'node_modules', 'prebuild-install', 'bin.js');
const cwd = join(root, 'node_modules', 'better-sqlite3');
if (!existsSync(binJs)) {
  console.error('prebuild-install not found — run npm install first.');
  process.exit(1);
}
console.log(`Fetching better-sqlite3 prebuild for Electron ${target} (${process.platform}-${process.arch})…`);
const result = spawnSync(process.execPath, [
  binJs, '--runtime', 'electron', '--target', target,
  '--arch', process.arch, '--platform', process.platform,
], { cwd, stdio: 'inherit' });
if (result.status !== 0) {
  console.error('Prebuild download failed. Falling back to a source build requires VS Build Tools + Python:');
  console.error('  npx electron-builder install-app-deps');
  process.exit(result.status ?? 1);
}
console.log('better-sqlite3 Electron prebuild installed.');
