import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  SYSTEM_KEYS,
  MESSAGES,
  buildScript,
  powerShellArgs,
  parsePowerShellOutput,
  interpretSystemState,
  createSystemControl,
} = require('../src/main/windows-system.js');

/** Réponse Windows complète : les cinq réglages sont connus et éteints. */
const FULL_OK = {
  action: { done: false, ok: false, code: 'none' },
  radios: { status: 'ok', access: 'allowed', wifi: { count: 1, state: 'on' }, bluetooth: { count: 1, state: 'off' } },
  airplane: { status: 'ok', on: false },
  energySaver: { status: 'ok', on: false },
  doNotDisturb: { status: 'ok', on: false, profile: 'Unrestricted' },
};

/** Faux exécuteur Windows PowerShell : renvoie le JSON fourni, ou lève une erreur. */
function fakeRun(result) {
  if (result instanceof Error) return async () => { throw result; };
  return async () => (typeof result === 'string' ? result : JSON.stringify(result));
}

test('les réglages de Windows pilotés sont au nombre de cinq', () => {
  assert.deepEqual([...SYSTEM_KEYS], ['wifi', 'bluetooth', 'airplane', 'energySaver', 'doNotDisturb']);
  for (const key of SYSTEM_KEYS) assert.ok(typeof MESSAGES === 'object' && key in MESSAGES === false);
});

test('le script PowerShell est complet et utilise des valeurs par défaut sûres', () => {
  const state = buildScript();
  assert.match(state, /\$evolveAction = 'state'/);
  assert.match(state, /\$evolveKey = ''/);
  assert.match(state, /\$evolveOn = 0/);
  assert.match(state, /class EvolveNative/);
  assert.match(state, /ConvertTo-Json -Depth 5 -Compress/);
  assert.doesNotMatch(state, /__NATIVE_CODE__/);

  const set = buildScript({ action: 'set', key: 'wifi', on: 1 });
  assert.match(set, /\$evolveAction = 'set'/);
  assert.match(set, /\$evolveKey = 'wifi'/);
  assert.match(set, /\$evolveOn = 1/);

  // Une clé inconnue ou une valeur non booléenne sont neutralisées.
  const safe = buildScript({ action: 'set', key: 'inconnu', on: 9 });
  assert.match(safe, /\$evolveKey = ''/);
  assert.match(safe, /\$evolveOn = 0/);
});

test('powerShellArgs encode le script en base64 UTF-16LE', () => {
  const script = buildScript({ action: 'set', key: 'bluetooth', on: 1 });
  const args = powerShellArgs(script);
  assert.equal(args[0], '-NoLogo');
  assert.equal(args.at(-2), '-EncodedCommand');
  const decoded = Buffer.from(args.at(-1), 'base64').toString('utf16le');
  assert.equal(decoded, script);
});

test('parsePowerShellOutput prend la dernière ligne JSON valide', () => {
  const json = JSON.stringify({ action: { code: 'ok' }, radios: { status: 'ok' } });
  assert.deepEqual(parsePowerShellOutput(`avertissement\n${json}`), JSON.parse(json));
  assert.deepEqual(parsePowerShellOutput(json), JSON.parse(json));
  assert.throws(() => parsePowerShellOutput(''));
  assert.throws(() => parsePowerShellOutput('rien de json ici'));
});

test('interpretSystemState déduit lisibilité et permission de chaque réglage', () => {
  const base = structuredClone(FULL_OK);

  // Wi-Fi absent : réglage non disponible, sans erreur.
  const noWifi = interpretSystemState({ ...base, radios: { ...base.radios, wifi: { count: 0, state: 'unknown' } } });
  assert.equal(noWifi.wifi.supported, false);
  assert.equal(noWifi.wifi.reason, MESSAGES.wifiAbsent);

  // Mode avion actif : les radios restent lisibles mais non modifiables.
  const airborne = interpretSystemState({ ...base, airplane: { status: 'ok', on: true } });
  assert.equal(airborne.airplane.on, true);
  assert.equal(airborne.wifi.canSet, false);
  assert.equal(airborne.wifi.reason, MESSAGES.airplaneOn);
  assert.equal(airborne.wifi.on, false, 'le Wi-Fi est annoncé éteint en mode avion');

  // Confidentialité : le contrôle des radios est refusé par l'utilisateur.
  const denied = interpretSystemState({ ...base, radios: { ...base.radios, access: 'denied-by-user' } });
  assert.equal(denied.wifi.canSet, false);
  assert.equal(denied.wifi.reason, MESSAGES.radiosDenied);

  // Confidentialité : bloqué par une stratégie de Windows.
  const blocked = interpretSystemState({ ...base, radios: { ...base.radios, access: 'denied-by-system' } });
  assert.equal(blocked.wifi.reason, MESSAGES.radiosBlocked);

  // Radio désactivée matériellement.
  const disabled = interpretSystemState({ ...base, radios: { ...base.radios, wifi: { count: 1, state: 'disabled' } } });
  assert.equal(disabled.wifi.canSet, false);
  assert.equal(disabled.wifi.reason, MESSAGES.radioDisabled);

  // Tout va bien : le Wi-Fi est modifiable.
  const ok = interpretSystemState(base);
  assert.equal(ok.wifi.supported, true);
  assert.equal(ok.wifi.on, true);
  assert.equal(ok.wifi.canSet, true);

  // Radios illisibles : Wi-Fi et Bluetooth deviennent indisponibles.
  const noRadios = interpretSystemState({ ...base, radios: { status: 'error', access: 'none', wifi: { count: 0, state: 'unknown' }, bluetooth: { count: 0, state: 'unknown' } } });
  assert.equal(noRadios.wifi.supported, false);
  assert.equal(noRadios.wifi.reason, MESSAGES.radiosUnavailable);

  // Économie d'énergie et « Ne pas déranger » dépendent de Windows.
  const saverOff = interpretSystemState({ ...base, energySaver: { status: 'error', on: false }, doNotDisturb: { status: 'error', on: false, profile: '' } });
  assert.equal(saverOff.energySaver.reason, MESSAGES.saverUnavailable);
  assert.equal(saverOff.doNotDisturb.reason, MESSAGES.dndUnavailable);

  const saverOn = interpretSystemState({ ...base, energySaver: { status: 'ok', on: true }, doNotDisturb: { status: 'ok', on: true, profile: 'PriorityOnly' } });
  assert.equal(saverOn.energySaver.on, true);
  assert.equal(saverOn.doNotDisturb.on, true);
});

test('sous Windows, la lecture renvoie l’état réel sans jamais rejeter', async () => {
  const control = createSystemControl({ run: fakeRun(FULL_OK), platform: 'win32' });
  const result = await control.readState();
  assert.equal(result.ok, true);
  assert.equal(result.values.wifi.on, true);
  assert.equal(result.values.airplane.on, false);
  assert.equal(result.values.doNotDisturb.on, false);
});

test('un changement réussi renvoie l’état relu dans Windows', async () => {
  const toggled = { ...FULL_OK, action: { done: true, ok: true, code: 'ok' }, radios: { ...FULL_OK.radios, wifi: { count: 1, state: 'off' } } };
  const control = createSystemControl({ run: fakeRun(toggled), platform: 'win32' });
  const result = await control.setToggle('wifi', false);
  assert.equal(result.ok, true);
  assert.equal(result.reason, null);
  assert.equal(result.values.wifi.on, false);
});

test('un refus de Windows devient une raison lisible, jamais une exception', async () => {
  const denied = { ...FULL_OK, action: { done: true, ok: false, code: 'denied-by-user' } };
  const control = createSystemControl({ run: fakeRun(denied), platform: 'win32' });
  const result = await control.setToggle('wifi', true);
  assert.equal(result.ok, false);
  assert.equal(result.reason, MESSAGES.radiosDenied);
});

test('clé inconnue ou valeur invalide : pas d’appel à Windows', async () => {
  let called = false;
  const control = createSystemControl({
    run: async () => { called = true; return JSON.stringify(FULL_OK); },
    platform: 'win32',
  });
  assert.deepEqual(await control.setToggle('inconnu', true), { ok: false, reason: MESSAGES.unknownKey });
  assert.deepEqual(await control.setToggle('wifi', 'oui'), { ok: false, reason: MESSAGES.invalidValue });
  assert.equal(called, false, 'aucun script Windows exécuté pour une demande invalide');
});

test('une panne de Windows est signalée sans rejeter la promesse', async () => {
  const control = createSystemControl({ run: fakeRun(new Error('planté')), platform: 'win32' });
  const state = await control.readState();
  assert.equal(state.ok, false);
  assert.ok(state.reason);
  const toggle = await control.setToggle('wifi', true);
  assert.equal(toggle.ok, false);
  assert.equal(toggle.reason, MESSAGES.noAnswer);
});

test('une réponse illisible est traitée comme une lecture impossible', async () => {
  const control = createSystemControl({ run: fakeRun('pas du json'), platform: 'win32' });
  const result = await control.readState();
  assert.equal(result.ok, false);
  assert.equal(result.reason, MESSAGES.unreadable);
});

test('hors de Windows, tout est non disponible et aucun script n’est lancé', async () => {
  let called = false;
  const control = createSystemControl({
    run: async () => { called = true; return JSON.stringify(FULL_OK); },
    platform: 'linux',
  });
  const state = await control.readState();
  assert.equal(state.ok, true);
  for (const key of SYSTEM_KEYS) {
    assert.equal(state.values[key].supported, false);
    assert.equal(state.values[key].reason, MESSAGES.windowsOnly);
  }
  const toggle = await control.setToggle('wifi', true);
  assert.equal(toggle.ok, false);
  assert.equal(toggle.reason, MESSAGES.windowsOnly);
  assert.equal(called, false);
});

test('le délai d’attente de Windows est signalé comme absence de réponse', async () => {
  const killed = Object.assign(new Error('timeout'), { killed: true });
  const control = createSystemControl({ run: fakeRun(killed), platform: 'win32' });
  const state = await control.readState();
  assert.equal(state.ok, false);
  assert.equal(state.reason, MESSAGES.noAnswer);
});
