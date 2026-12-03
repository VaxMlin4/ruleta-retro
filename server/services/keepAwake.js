'use strict';

const { spawn } = require('child_process');
const { getEvent } = require('../db');

/**
 * Evita que Windows suspenda el equipo / apague la pantalla
 * mientras el evento está en_curso.
 * Usa SetThreadExecutionState en un proceso PowerShell persistente.
 */
let child = null;
let active = false;

const HOLD_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class KeepAwakeNative {
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern uint SetThreadExecutionState(uint esFlags);
}
"@
$ES_CONTINUOUS = [uint32]0x80000000
$ES_SYSTEM_REQUIRED = [uint32]0x00000001
$ES_DISPLAY_REQUIRED = [uint32]0x00000002
$flags = $ES_CONTINUOUS -bor $ES_SYSTEM_REQUIRED -bor $ES_DISPLAY_REQUIRED
[void][KeepAwakeNative]::SetThreadExecutionState($flags)
try {
  while ($true) {
    [void][KeepAwakeNative]::SetThreadExecutionState($flags)
    Start-Sleep -Seconds 30
  }
} finally {
  [void][KeepAwakeNative]::SetThreadExecutionState($ES_CONTINUOUS)
}
`;

function isWindows() {
  return process.platform === 'win32';
}

function start(reason = 'evento') {
  if (!isWindows()) {
    active = true;
    return { ok: true, skipped: true, reason: 'solo Windows' };
  }
  if (child && !child.killed) {
    active = true;
    return { ok: true, already: true };
  }
  try {
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', HOLD_SCRIPT],
      { windowsHide: true, stdio: 'ignore' }
    );
    child.on('exit', () => {
      child = null;
      active = false;
    });
    child.unref();
    active = true;
    console.log(`[keepAwake] activo (${reason})`);
    return { ok: true };
  } catch (err) {
    console.warn('[keepAwake] no se pudo activar:', err.message);
    return { ok: false, message: err.message };
  }
}

function stop(reason = 'fin') {
  active = false;
  if (!child) return { ok: true, already: true };
  try {
    child.kill();
  } catch (_) {
    /* */
  }
  child = null;
  console.log(`[keepAwake] liberado (${reason})`);
  return { ok: true };
}

function syncFromEvent() {
  const event = getEvent();
  if (event && event.estado === 'en_curso') return start('sync en_curso');
  return stop('sync no en_curso');
}

function isActive() {
  return active && (!isWindows() || (child && !child.killed));
}

process.on('exit', () => stop('exit'));
process.on('SIGINT', () => {
  stop('SIGINT');
  process.exit(0);
});
process.on('SIGTERM', () => {
  stop('SIGTERM');
  process.exit(0);
});

module.exports = { start, stop, syncFromEvent, isActive };
