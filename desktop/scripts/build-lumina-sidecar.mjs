import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(desktopRoot, '..');
const release = process.argv.includes('--release');
const rustcInfo = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
const hostTriple = rustcInfo.match(/^host:\s*(.+)$/m)?.[1];
if (!hostTriple) throw new Error('Could not detect the Rust host target triple.');
const target =
  process.env.TAURI_ENV_TARGET_TRIPLE ?? hostTriple;
const cargoArgs = ['build', '--manifest-path', resolve(repoRoot, 'cli/Cargo.toml'), '--bin', 'lumina'];
if (release) cargoArgs.push('--release');

const executable = target.includes('windows') ? 'lumina.exe' : 'lumina';
const profile = release ? 'release' : 'debug';
const source = resolve(repoRoot, 'cli', 'target', profile, executable);
const destination = resolve(
  desktopRoot,
  'src-tauri',
  'binaries',
  `lumina-${target}${target.includes('windows') ? '.exe' : ''}`,
);

mkdirSync(dirname(destination), { recursive: true });
const createdPlaceholder = !existsSync(destination);
if (createdPlaceholder) writeFileSync(destination, '');

try {
  execFileSync('cargo', cargoArgs, { cwd: repoRoot, stdio: 'inherit' });
  const sourceInfo = statSync(source);
  if (!sourceInfo.isFile() || sourceInfo.size === 0) throw new Error(`CLI build output is missing or empty: ${source}`);
  copyFileSync(source, destination);
  if (statSync(destination).size === 0) throw new Error(`CLI sidecar is empty after copy: ${destination}`);
  if (!target.includes('windows')) chmodSync(destination, 0o755);
} catch (error) {
  if (createdPlaceholder) rmSync(destination, { force: true });
  throw error;
}
