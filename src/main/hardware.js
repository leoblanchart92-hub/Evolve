'use strict';

const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

function cpuTimes() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    for (const value of Object.values(cpu.times)) total += value;
    idle += cpu.times.idle;
  }
  return { idle, total, count: cpus.length, model: cpus[0]?.model || 'Processeur inconnu' };
}

function cpuLoad(previous, current) {
  if (!previous) return 0;
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, (1 - idle / total) * 100));
}

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

async function readWindowsSnapshot() {
  if (process.platform !== 'win32') return { gpus: [], engines: [], gpuMemory: [], processes: [] };
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$gpus = @(Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM, DriverVersion)',
    '$engines = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Select-Object Name, UtilizationPercentage)',
    '$gpuMemory = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | Select-Object Name, DedicatedUsage, DedicatedLimit)',
    '$processes = @(Get-Process | Select-Object Name, Id, CPU, WorkingSet64, MainWindowTitle)',
    '[pscustomobject]@{ gpus = $gpus; engines = $engines; gpuMemory = $gpuMemory; processes = $processes } | ConvertTo-Json -Depth 4 -Compress',
  ].join('; ');
  try {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script,
    ], { windowsHide: true, timeout: 12000, maxBuffer: 4 * 1024 * 1024 });
    const parsed = JSON.parse(String(stdout).replace(/^\uFEFF/, '').trim());
    return {
      gpus: asArray(parsed.gpus),
      engines: asArray(parsed.engines),
      gpuMemory: asArray(parsed.gpuMemory),
      processes: asArray(parsed.processes),
    };
  } catch {
    return { gpus: [], engines: [], gpuMemory: [], processes: [] };
  }
}

function buildGpu(data) {
  const adapters = data.gpus.filter((gpu) => gpu && gpu.Name);
  const engines = data.engines.map((item) => Number(item.UtilizationPercentage)).filter(Number.isFinite);
  const memory = data.gpuMemory;
  const dedicatedUsed = memory.reduce((sum, item) => sum + (Number(item.DedicatedUsage) || 0), 0);
  const dedicatedTotal = memory.reduce((sum, item) => sum + (Number(item.DedicatedLimit) || 0), 0);
  // Win32_VideoController.AdapterRAM est souvent tronqué à 4 Gio ; ne pas
  // l'utiliser comme capacité VRAM de secours, afin de ne pas afficher un faux total.
  const totalBytes = dedicatedTotal || 0;
  return {
    available: adapters.length > 0,
    name: adapters.map((item) => String(item.Name).trim()).filter(Boolean).join(' · ') || 'Carte graphique non détectée',
    load: engines.length ? Math.max(0, Math.min(100, Math.max(...engines))) : null,
    dedicatedUsedBytes: dedicatedUsed || null,
    dedicatedTotalBytes: totalBytes || null,
    driverVersion: adapters.map((item) => item.DriverVersion).filter(Boolean)[0] || null,
  };
}

function buildProcesses(rawProcesses, previous, now, logicalProcessors) {
  const next = new Map();
  const elapsed = previous.time ? Math.max(0.25, (now - previous.time) / 1000) : 0;
  const rows = rawProcesses.map((item) => {
    const pid = Number(item.Id);
    const cpuSeconds = Number(item.CPU) || 0;
    const memoryBytes = Number(item.WorkingSet64) || 0;
    const old = previous.byPid.get(pid);
    const cpuPercent = old && elapsed > 0
      ? Math.max(0, Math.min(100, ((cpuSeconds - old.cpuSeconds) / elapsed / logicalProcessors) * 100))
      : 0;
    if (Number.isInteger(pid) && pid > 0) next.set(pid, { cpuSeconds });
    return { pid, name: String(item.Name || 'Processus'), title: String(item.MainWindowTitle || ''), cpuPercent, memoryBytes };
  }).filter((item) => Number.isInteger(item.pid) && item.pid > 0);
  rows.sort((a, b) => b.memoryBytes - a.memoryBytes);
  previous.byPid = next;
  previous.time = now;
  return rows.slice(0, 100);
}

function createHardwareMonitor() {
  let previousCpu = null;
  const previousProcesses = { time: 0, byPid: new Map() };
  let cachedSnapshot = null;
  let cachedAt = 0;
  let pending = null;

  async function snapshot() {
    const requestedAt = Date.now();
    if (cachedSnapshot && requestedAt - cachedAt < 1200) return cachedSnapshot;
    if (pending) return pending;

    pending = (async () => {
      const currentCpu = cpuTimes();
      const load = cpuLoad(previousCpu, currentCpu);
      previousCpu = currentCpu;
      const windows = await readWindowsSnapshot();
      const totalBytes = os.totalmem();
      const freeBytes = os.freemem();
      const logicalProcessors = Math.max(1, currentCpu.count || 1);
      const processes = buildProcesses(windows.processes, previousProcesses, Date.now(), logicalProcessors);
      const capturedAt = Date.now();
      return {
        capturedAt: new Date(capturedAt).toISOString(),
        cpu: { load: Math.round(load * 10) / 10, name: currentCpu.model, logicalProcessors },
        ram: {
          totalBytes, usedBytes: Math.max(0, totalBytes - freeBytes), freeBytes,
          load: totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 1000) / 10 : 0,
        },
        gpu: buildGpu(windows),
        processes,
        processCount: processes.length,
      };
    })();

    try {
      cachedSnapshot = await pending;
      cachedAt = Date.now();
      return cachedSnapshot;
    } finally {
      pending = null;
    }
  }

  return { snapshot };
}

module.exports = { createHardwareMonitor, cpuLoad, buildGpu, buildProcesses };
