import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { cpuLoad, buildGpu, buildProcesses } = require('../src/main/hardware');

test('le calcul de charge CPU utilise la variation des compteurs système', () => {
  assert.equal(cpuLoad(null, { idle: 20, total: 40 }), 0);
  assert.equal(cpuLoad({ idle: 60, total: 100 }, { idle: 110, total: 200 }), 50);
  assert.equal(cpuLoad({ idle: 100, total: 100 }, { idle: 100, total: 100 }), 0);
});

test('les informations GPU utilisent les compteurs Windows disponibles', () => {
  const gpu = buildGpu({
    gpus: [{ Name: 'Carte graphique de test', AdapterRAM: 0, DriverVersion: '1.0' }],
    engines: [{ UtilizationPercentage: 34 }, { UtilizationPercentage: 72 }],
    gpuMemory: [{ DedicatedUsage: 1024, DedicatedLimit: 4096 }],
  });
  assert.equal(gpu.available, true);
  assert.equal(gpu.name, 'Carte graphique de test');
  assert.equal(gpu.load, 72);
  assert.equal(gpu.dedicatedUsedBytes, 1024);
  assert.equal(gpu.dedicatedTotalBytes, 4096);
});

test('la liste des processus calcule le CPU et trie par mémoire', () => {
  const previous = { time: 5000, byPid: new Map([[42, { cpuSeconds: 10 }]]) };
  const rows = buildProcesses([
    { Id: 42, Name: 'Application', CPU: 12, WorkingSet64: 100, MainWindowTitle: 'Fenêtre' },
    { Id: 43, Name: 'Autre', CPU: 1, WorkingSet64: 300, MainWindowTitle: '' },
  ], previous, 10000, 4);
  assert.equal(rows[0].pid, 43);
  assert.equal(rows[1].pid, 42);
  assert.equal(rows[1].cpuPercent, 10);
  assert.equal(rows[1].title, 'Fenêtre');
});
