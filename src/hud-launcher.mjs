import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function runChecked(cmd, args, cwd = ROOT_DIR) {
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

export function launchHud(options = {}) {
  const buildOnly = Boolean(options.build);
  const install = Boolean(options.install);
  const dataDir = options.dataDir || '';
  const platform = process.platform;

  if (platform === 'darwin') {
    const appPath = path.join(ROOT_DIR, 'dist', 'T3 Token HUD.app');
    const buildScript = path.join(ROOT_DIR, 'macos', 'build.sh');
    const executable = path.join(appPath, 'Contents', 'MacOS', 'T3TokenHUD');
    const builtAt = fs.statSync(executable, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const needsBuild = [buildScript, path.join(ROOT_DIR, 'macos', 'T3TokenHUD.swift')]
      .some(source => fs.statSync(source).mtimeMs > builtAt);
    if (buildOnly || install || needsBuild) {
      const buildArgs = [buildScript];
      if (install) buildArgs.push('--install');
      runChecked('bash', buildArgs);
      if (buildOnly) return;
    }
    const targetApp =
      install && fs.existsSync('/Applications/T3 Token HUD.app')
        ? '/Applications/T3 Token HUD.app'
        : appPath;
    runChecked('open', [targetApp]);
    return;
  }

  if (platform === 'win32') {
    const psScript = path.join(ROOT_DIR, 'windows', 'T3TokenHUD.ps1');
    const installScript = path.join(ROOT_DIR, 'windows', 'install-startup.ps1');
    if (!fs.existsSync(psScript)) {
      throw new Error(`Missing Windows HUD script at ${psScript}`);
    }

    if (buildOnly) {
      console.log('Windows HUD uses built-in PowerShell + WPF (no compilation required).');
      if (install) {
        runChecked('powershell.exe', [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          installScript,
          '-AutoStart',
        ]);
      }
      return;
    }

    const psArgs = [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-STA',
      '-File',
      psScript,
      '-NodePath',
      process.execPath,
      '-RepoRoot',
      ROOT_DIR,
    ];
    if (dataDir) {
      psArgs.push('-DataDir', dataDir);
    }

    const child = spawn('powershell.exe', psArgs, {
      cwd: ROOT_DIR,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();
    console.log('Launched Windows T3 Token HUD in background (check floating capsule & system tray).');
    return;
  }

  console.log(
    `Native Floating Capsule HUD currently supports macOS and Windows (detected ${platform}).\n` +
      'Use `npm run dashboard` for the Web Dashboard (http://127.0.0.1:4318) or `npm run cli` for terminal stats.',
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const args = process.argv.slice(2);
  let build = false;
  let install = false;
  let dataDir = '';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--build') build = true;
    else if (args[i] === '--install') install = true;
    else if (args[i] === '--data-dir' && args[i + 1]) dataDir = args[++i];
  }
  launchHud({ build, install, dataDir });
}
