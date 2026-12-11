'use strict';

const { execFile } = require('node:child_process');

const WINDOWS_SETTINGS = Object.freeze({
  wifi: 'ms-settings:network-wifi',
  bluetooth: 'ms-settings:bluetooth',
  airplane: 'ms-settings:network-airplanemode',
  energySaver: 'ms-settings:batterysaver',
  nightLight: 'ms-settings:nightlight',
  doNotDisturb: 'ms-settings:notifications',
});

function readBattery() {
  if (process.platform !== 'win32') return Promise.resolve({ available: false, reason: 'Windows uniquement.' });
  const script = "$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($null -eq $b) { '{\\"available\\":false}' } else { @{available=$true; percent=[int]$b.EstimatedChargeRemaining; status=[int]$b.BatteryStatus} | ConvertTo-Json -Compress }";
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 5000, maxBuffer: 16 * 1024,
    }, (error, stdout) => {
      if (error) return resolve({ available: false, reason: 'Lecture de la batterie impossible.' });
      try {
        const value = JSON.parse(String(stdout).trim());
        resolve(value.available ? {
          available: true,
          percent: Math.max(0, Math.min(100, Number(value.percent) || 0)),
          charging: [6, 7, 8, 9].includes(Number(value.status)),
        } : { available: false, reason: 'Aucune batterie détectée.' });
      } catch {
        resolve({ available: false, reason: 'Réponse Windows illisible.' });
      }
    });
  });
}

module.exports = { readBattery, WINDOWS_SETTINGS };
