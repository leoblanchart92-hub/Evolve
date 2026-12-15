'use strict';

/**
 * Evolve — Réglages de Windows.
 *
 * Lit la batterie et pilote les cinq réglages des paramètres rapides :
 * Wi-Fi, Bluetooth, mode avion, économie d’énergie et « Ne pas déranger ».
 * Tout passe par Windows PowerShell, sans droit administrateur :
 *   - radios Wi-Fi et Bluetooth : API Radio de Windows (WinRT), qui respecte
 *     le réglage de confidentialité « Autoriser les applications à contrôler
 *     les radios » ;
 *   - mode avion : gestionnaire de radios de Windows (RadioManagementAPI) ;
 *   - économie d’énergie : état WNF du réglage de Windows 11 24H2 ou plus
 *     récent ;
 *   - « Ne pas déranger » : service QuietHoursSettings de Windows.
 *
 * Chaque changement est relu dans Windows avant d’être annoncé comme
 * appliqué ; les lectures seules ne modifient rien. Ce module n’écrit aucun
 * fichier.
 */

const { execFile } = require('node:child_process');

/** Réglages de Windows pilotés depuis les paramètres rapides d’Evolve. */
const SYSTEM_KEYS = Object.freeze(['wifi', 'bluetooth', 'airplane', 'energySaver', 'doNotDisturb']);

/** Pages de paramètres Windows ouvertes par la passerelle (raccourci « ouvrir les paramètres »). */
const WINDOWS_SETTINGS = Object.freeze({
  wifi: 'ms-settings:network-wifi',
  bluetooth: 'ms-settings:bluetooth',
  airplane: 'ms-settings:network-airplanemode',
  energySaver: 'ms-settings:batterysaver',
  doNotDisturb: 'ms-settings:quiethours',
});

/** Messages destinés à l’utilisateur (l’interface les affiche tels quels). */
const MESSAGES = Object.freeze({
  windowsOnly: 'Windows uniquement.',
  unreadable: 'L’état de Windows n’a pas pu être lu.',
  noAnswer: 'Windows n’a pas répondu.',
  notApplied: 'Windows n’a pas appliqué le changement.',
  refused: 'Windows a refusé le changement.',
  unknownKey: 'Réglage inconnu.',
  invalidValue: 'Valeur refusée.',
  radiosUnavailable: 'Les radios de Windows ne répondent pas.',
  wifiAbsent: 'Aucune carte Wi-Fi détectée.',
  bluetoothAbsent: 'Aucun adaptateur Bluetooth détecté.',
  radiosDenied: 'Le contrôle des radios est désactivé dans les paramètres de confidentialité de Windows.',
  radiosBlocked: 'Le contrôle des radios est bloqué par une stratégie de Windows.',
  airplaneOn: 'Indisponible en mode avion.',
  radioDisabled: 'La radio est désactivée par l’interrupteur de l’appareil.',
  airplaneUnavailable: 'Le mode avion de Windows est indisponible.',
  saverUnavailable: 'L’économie d’énergie demande Windows 11 24H2 ou plus récent.',
  dndUnavailable: 'Le mode « Ne pas déranger » de Windows est indisponible.',
});

/** Durées maximales d’un appel à Windows PowerShell, en millisecondes. */
const STATE_TIMEOUT = 15000;
const ACTION_TIMEOUT = 20000;

/**
 * Code C# compilé par Windows PowerShell (Add-Type) : appels COM et WNF que
 * PowerShell ne sait pas faire directement. Aucun paramètre ne transite par
 * une ligne de commande visible : tout est appelé en mémoire.
 */
const NATIVE_CODE = [
  'using System;',
  'using System.Runtime.InteropServices;',
  'public class EvolveNative {',
  '[ComImport,Guid("DB3AFBFB-08E6-46C6-AA70-BF9A34C30AB7"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  'private interface IRadioManager {',
  '[PreserveSig] int IsRMSupported(out int supported);',
  '[PreserveSig] int GetUIRadioInstances(out IntPtr instances);',
  '[PreserveSig] int GetSystemRadioState(out int radiosEnabled, out int reserved, out int reason);',
  '[PreserveSig] int SetSystemRadioState(int radiosEnabled);',
  '[PreserveSig] int Refresh();',
  '[PreserveSig] int OnHardwareSliderChange(int param1, int param2);',
  '}',
  '[ComImport,Guid("6BFF4732-81EC-4FFB-AE67-B6C1BC29631F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  'private interface IQuietHoursSettings {',
  '[PreserveSig] int get_UserSelectedProfile([MarshalAs(UnmanagedType.LPWStr)] out string profileId);',
  '[PreserveSig] int put_UserSelectedProfile([MarshalAs(UnmanagedType.LPWStr)] string profileId);',
  '}',
  'private static object Create(string clsid) {',
  'Type type = Type.GetTypeFromCLSID(new Guid(clsid));',
  'if (type == null) return null;',
  'return Activator.CreateInstance(type);',
  '}',
  'public static int AirplaneRead() {',
  'try {',
  'object instance = Create("581333F6-28DB-41BE-BC7A-FF201F12F3F6");',
  'if (instance == null) return -1;',
  'try {',
  'IRadioManager manager = (IRadioManager)instance;',
  'int radiosEnabled; int reserved; int reason;',
  'int hr = manager.GetSystemRadioState(out radiosEnabled, out reserved, out reason);',
  'if (hr != 0) return -1;',
  'return radiosEnabled == 0 ? 1 : 0;',
  '} finally { Marshal.ReleaseComObject(instance); }',
  '} catch (Exception) { return -1; }',
  '}',
  'public static int AirplaneWrite(int on) {',
  'try {',
  'object instance = Create("581333F6-28DB-41BE-BC7A-FF201F12F3F6");',
  'if (instance == null) return -1;',
  'try {',
  'IRadioManager manager = (IRadioManager)instance;',
  'return manager.SetSystemRadioState(on != 0 ? 0 : 1);',
  '} finally { Marshal.ReleaseComObject(instance); }',
  '} catch (Exception error) { return error.HResult; }',
  '}',
  'public static string DndRead() {',
  'try {',
  'object instance = Create("F53321FA-34F8-4B7F-B9A3-361877CB94CF");',
  'if (instance == null) return null;',
  'try {',
  'IQuietHoursSettings settings = (IQuietHoursSettings)instance;',
  'string selected;',
  'int hr = settings.get_UserSelectedProfile(out selected);',
  'if (hr != 0) return null;',
  'return selected ?? "";',
  '} finally { Marshal.ReleaseComObject(instance); }',
  '} catch (Exception) { return null; }',
  '}',
  'public static int DndWrite(int on) {',
  'try {',
  'object instance = Create("F53321FA-34F8-4B7F-B9A3-361877CB94CF");',
  'if (instance == null) return -1;',
  'try {',
  'IQuietHoursSettings settings = (IQuietHoursSettings)instance;',
  'string wanted = on != 0 ? "Microsoft.QuietHoursProfile.PriorityOnly" : "Microsoft.QuietHoursProfile.Unrestricted";',
  'return settings.put_UserSelectedProfile(wanted);',
  '} finally { Marshal.ReleaseComObject(instance); }',
  '} catch (Exception error) { return error.HResult; }',
  '}',
  '[DllImport("ntdll.dll")]',
  'private static extern int NtQueryWnfStateData(ref ulong stateName, IntPtr typeId, IntPtr explicitScope, out uint changeStamp, out uint buffer, ref uint bufferSize);',
  '[DllImport("ntdll.dll")]',
  'private static extern int NtUpdateWnfStateData(ref ulong stateName, ref uint buffer, uint length, IntPtr typeId, IntPtr explicitScope, uint matchingChangeStamp, int checkStamp);',
  '[DllImport("ntdll.dll")]',
  'private static extern int RtlPublishWnfStateData(ulong stateName, IntPtr typeId, ref uint buffer, uint length, IntPtr explicitScope);',
  'private const ulong EnergySaverOverride = 0x41C6013DA3BC3075UL;',
  'public static int SaverRead() {',
  'try {',
  'ulong name = EnergySaverOverride; uint changeStamp = 0; uint value = 0; uint size = 4;',
  'int status = NtQueryWnfStateData(ref name, IntPtr.Zero, IntPtr.Zero, out changeStamp, out value, ref size);',
  'if (status != 0 || size != 4) return -1;',
  'if (value == 1) return 1;',
  'if (value == 0 || value == 2) return 0;',
  'return -1;',
  '} catch (Exception) { return -1; }',
  '}',
  'public static int SaverWrite(int on) {',
  'try {',
  'uint value = on != 0 ? 1u : 2u; ulong name = EnergySaverOverride;',
  'int status = NtUpdateWnfStateData(ref name, ref value, 4, IntPtr.Zero, IntPtr.Zero, 0, 0);',
  'if (status != 0) status = RtlPublishWnfStateData(name, IntPtr.Zero, ref value, 4, IntPtr.Zero);',
  'return status;',
  '} catch (Exception error) { return error.HResult; }',
  '}',
  '}',
].join('\n');

/** Début du script : réponse par défaut, complétée par les sections suivantes. */
const SCRIPT_SETUP = `$result = @{
  action = @{ done = $false; ok = $false; code = 'none' }
  radios = @{ status = 'error'; access = 'none'; wifi = @{ count = 0; state = 'unknown' }; bluetooth = @{ count = 0; state = 'unknown' } }
  airplane = @{ status = 'error'; on = $false }
  energySaver = @{ status = 'error'; on = $false }
  doNotDisturb = @{ status = 'error'; on = $false; profile = '' }
}`;

/** Radios Wi-Fi et Bluetooth : API Radio de Windows (WinRT). */
const SCRIPT_RADIOS = `try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime]
  $null = [Windows.Devices.Radios.RadioState,Windows.System.Devices,ContentType=WindowsRuntime]
  $null = [Windows.Devices.Radios.RadioKind,Windows.System.Devices,ContentType=WindowsRuntime]
  $null = [Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime]
  $evolveAsTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  function Await-Evolve($operation, $type) {
    $task = ($evolveAsTask.MakeGenericMethod($type)).Invoke($null, @($operation))
    if (-not $task.Wait(8000)) { return $null }
    return ,$task.Result
  }
  function Read-EvolveRadios {
    $list = Await-Evolve ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
    if ($null -eq $list) { return $null }
    return ,$list
  }
  function Measure-EvolveRadio($radios, $kind) {
    $matching = @($radios | Where-Object { [int]$_.Kind -eq $kind })
    $anyOn = $false
    $anyOff = $false
    $anyDisabled = $false
    foreach ($radio in $matching) {
      $value = [int]$radio.State
      if ($value -eq 1) { $anyOn = $true }
      elseif ($value -eq 2) { $anyOff = $true }
      elseif ($value -eq 3) { $anyDisabled = $true }
    }
    $state = 'unknown'
    if ($matching.Count -eq 0) { $state = 'absent' }
    elseif ($anyOn) { $state = 'on' }
    elseif ($anyOff) { $state = 'off' }
    elseif ($anyDisabled) { $state = 'disabled' }
    return @{ count = $matching.Count; state = $state }
  }
  function Set-EvolveRadios($kind, $on) {
    $radios = Read-EvolveRadios
    if ($null -eq $radios) { return 'timeout' }
    $matching = @($radios | Where-Object { [int]$_.Kind -eq $kind })
    if ($matching.Count -eq 0) { return 'absent' }
    $wanted = 2
    if ($on -eq 1) { $wanted = 1 }
    $changed = $false
    foreach ($radio in $matching) {
      $value = [int]$radio.State
      if ($value -eq $wanted) { continue }
      if ($value -eq 3) { return 'disabled' }
      $target = [Windows.Devices.Radios.RadioState]::Off
      if ($on -eq 1) { $target = [Windows.Devices.Radios.RadioState]::On }
      $status = $null
      try { $status = Await-Evolve ($radio.SetStateAsync($target)) ([Windows.Devices.Radios.RadioAccessStatus]) } catch { return 'error' }
      if ($null -eq $status) { return 'timeout' }
      $code = [int]$status
      if ($code -eq 2) { return 'denied-by-user' }
      if ($code -eq 3) { return 'denied-by-system' }
      if ($code -ne 1) { return 'error' }
      $changed = $true
    }
    if ($changed) {
      $wantedState = 'off'
      if ($on -eq 1) { $wantedState = 'on' }
      $confirmed = $false
      for ($attempt = 0; $attempt -lt 10; $attempt += 1) {
        Start-Sleep -m 150
        $after = Read-EvolveRadios
        if ($null -eq $after) { continue }
        if ((Measure-EvolveRadio $after $kind).state -eq $wantedState) { $confirmed = $true; break }
      }
      if (-not $confirmed) { return 'not-confirmed' }
    }
    return 'ok'
  }
  try {
    $access = Await-Evolve ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])
    if ($null -ne $access) {
      $code = [int]$access
      if ($code -eq 1) { $result.radios.access = 'allowed' }
      elseif ($code -eq 2) { $result.radios.access = 'denied-by-user' }
      elseif ($code -eq 3) { $result.radios.access = 'denied-by-system' }
    }
  } catch { $result.radios.access = 'unknown' }
  if ($evolveAction -eq 'set' -and $evolveKey -eq 'wifi') {
    $result.action.done = $true
    $result.action.code = Set-EvolveRadios 1 $evolveOn
    $result.action.ok = ($result.action.code -eq 'ok')
  } elseif ($evolveAction -eq 'set' -and $evolveKey -eq 'bluetooth') {
    $result.action.done = $true
    $result.action.code = Set-EvolveRadios 3 $evolveOn
    $result.action.ok = ($result.action.code -eq 'ok')
  }
  $radiosNow = Read-EvolveRadios
  if ($null -ne $radiosNow) {
    $result.radios.wifi = Measure-EvolveRadio $radiosNow 1
    $result.radios.bluetooth = Measure-EvolveRadio $radiosNow 3
    $result.radios.status = 'ok'
  }
} catch {
  if ($result.action.done -and $result.action.code -eq 'none') { $result.action.code = 'error' }
  $result.radios.status = 'error'
}`;

/** Mode avion, « Ne pas déranger » et économie d’énergie : COM et WNF en C#. */
const SCRIPT_NATIVE = `$nativeReady = $false
try {
  Add-Type -TypeDefinition @'
__NATIVE_CODE__
'@ -Language CSharp
  $nativeReady = $true
} catch {
  $nativeReady = $false
}
if ($nativeReady) {
  try {
    if ($evolveAction -eq 'set' -and $evolveKey -eq 'airplane') {
      $result.action.done = $true
      $hr = [EvolveNative]::AirplaneWrite($evolveOn)
      $confirmed = $false
      if ($hr -eq 0) {
        for ($attempt = 0; $attempt -lt 8; $attempt += 1) {
          Start-Sleep -m 150
          if ([EvolveNative]::AirplaneRead() -eq $evolveOn) { $confirmed = $true; break }
        }
      }
      if ($hr -ne 0) { $result.action.code = 'error' } elseif ($confirmed) { $result.action.code = 'ok' } else { $result.action.code = 'not-confirmed' }
      $result.action.ok = ($result.action.code -eq 'ok')
    }
    $airplane = [EvolveNative]::AirplaneRead()
    if ($airplane -ge 0) { $result.airplane.status = 'ok'; $result.airplane.on = ($airplane -eq 1) }
    if ($evolveAction -eq 'set' -and $evolveKey -eq 'doNotDisturb') {
      $result.action.done = $true
      $hr = [EvolveNative]::DndWrite($evolveOn)
      $confirmed = $false
      if ($hr -eq 0) {
        $wantedOn = ($evolveOn -eq 1)
        for ($attempt = 0; $attempt -lt 8; $attempt += 1) {
          $selected = [EvolveNative]::DndRead()
          if ($null -ne $selected -and $selected.Length -gt 0) {
            if (($selected.IndexOf('Unrestricted') -lt 0) -eq $wantedOn) { $confirmed = $true; break }
          }
          Start-Sleep -m 150
        }
      }
      if ($hr -ne 0) { $result.action.code = 'error' } elseif ($confirmed) { $result.action.code = 'ok' } else { $result.action.code = 'not-confirmed' }
      $result.action.ok = ($result.action.code -eq 'ok')
    }
    $selectedNow = [EvolveNative]::DndRead()
    if ($null -ne $selectedNow -and $selectedNow.Length -gt 0) {
      $result.doNotDisturb.status = 'ok'
      $result.doNotDisturb.on = ($selectedNow.IndexOf('Unrestricted') -lt 0)
      $dot = $selectedNow.LastIndexOf('.')
      if ($dot -ge 0) { $result.doNotDisturb.profile = $selectedNow.Substring($dot + 1) } else { $result.doNotDisturb.profile = $selectedNow }
    }
    $build = 0
    try {
      $version = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -Name CurrentBuildNumber -ErrorAction Stop
      $build = [int]$version.CurrentBuildNumber
    } catch { $build = 0 }
    if ($build -ge 26100) {
      if ($evolveAction -eq 'set' -and $evolveKey -eq 'energySaver') {
        $result.action.done = $true
        $status = [EvolveNative]::SaverWrite($evolveOn)
        $confirmed = $false
        if ($status -eq 0) {
          for ($attempt = 0; $attempt -lt 8; $attempt += 1) {
            if ([EvolveNative]::SaverRead() -eq $evolveOn) { $confirmed = $true; break }
            Start-Sleep -m 150
          }
        }
        if ($status -ne 0) { $result.action.code = 'error' } elseif ($confirmed) { $result.action.code = 'ok' } else { $result.action.code = 'not-confirmed' }
        $result.action.ok = ($result.action.code -eq 'ok')
      }
      $saver = [EvolveNative]::SaverRead()
      if ($saver -ge 0) { $result.energySaver.status = 'ok'; $result.energySaver.on = ($saver -eq 1) }
    }
  } catch {
    if ($result.action.done -and $result.action.code -eq 'none') { $result.action.code = 'error' }
  }
}`;

/** Fin du script : une demande non traitée est annoncée comme non prise en charge. */
const SCRIPT_END = `if ($result.action.done -and $result.action.code -eq 'none') { $result.action.code = 'error' }
if ($evolveAction -eq 'set' -and -not $result.action.done) {
  $result.action.done = $true
  $result.action.code = 'unsupported'
  $result.action.ok = $false
}
$result | ConvertTo-Json -Depth 5 -Compress`;

/** Script complet exécuté par Windows PowerShell : lecture, ou changement demandé. */
function buildScript({ action = 'state', key = '', on = 0 } = {}) {
  const safeAction = action === 'set' ? 'set' : 'state';
  const safeKey = SYSTEM_KEYS.includes(key) ? key : '';
  const safeOn = on === 1 ? 1 : 0;
  const header = [
    "$ErrorActionPreference = 'Stop'",
    `$evolveAction = '${safeAction}'`,
    `$evolveKey = '${safeKey}'`,
    `$evolveOn = ${safeOn}`,
  ].join('\n');
  const native = SCRIPT_NATIVE.replace('__NATIVE_CODE__', () => NATIVE_CODE);
  return [header, SCRIPT_SETUP, SCRIPT_RADIOS, native, SCRIPT_END].join('\n');
}

/** Arguments de Windows PowerShell : script encodé en base64 (UTF-16LE), sans guillemets à échapper. */
function powerShellArgs(script) {
  return [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ];
}

/**
 * Arguments du lancement sans script : le script passe par l’entrée standard,
 * ce qui évite la limite de longueur de la ligne de commande (un script encodé
 * en base64 dépasserait les ~32 Ko autorisés sous Windows).
 */
const RUN_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'];

/** Exécute un script Windows PowerShell (lu depuis l’entrée standard) et renvoie sa sortie. */
function runPowerShell(script, timeout) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', RUN_ARGS, { windowsHide: true, timeout, maxBuffer: 64 * 1024, input: script }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });
}

/** Extrait la réponse JSON du script (dernière ligne JSON valide). */
function parsePowerShellOutput(stdout) {
  const text = String(stdout ?? '').replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('sortie vide');
  for (const line of text.split(/\r?\n/).reverse()) {
    const candidate = line.trim();
    if (!candidate.startsWith('{') || !candidate.endsWith('}')) continue;
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      /* ligne ignorée */
    }
  }
  throw new Error('réponse illisible');
}

/** Entrée d’état d’un réglage : lisible (supported), actif (on), modifiable (canSet). */
function makeEntry(supported, on, canSet, note, reason) {
  return { supported, on, canSet, note: note ?? null, reason: reason ?? null };
}

/** Réglage non disponible sur ce système. */
function unavailable(reason, note = 'Indisponible') {
  return makeEntry(false, false, false, note, reason);
}

/** Les cinq réglages avec la même entrée. */
function everyKey(make) {
  return Object.fromEntries(SYSTEM_KEYS.map((key) => [key, make(key)]));
}

/** Ce que Windows a répondu → état des cinq réglages pour l’interface. */
function interpretSystemState(raw) {
  const radios = raw && typeof raw === 'object' ? raw.radios : null;
  const radiosOk = radios?.status === 'ok';
  const access = radios?.access ?? 'none';
  const airplaneRaw = raw?.airplane;
  const airplaneReady = airplaneRaw?.status === 'ok';
  const airplaneOn = airplaneReady && airplaneRaw.on === true;

  const radio = (info, absentReason) => {
    if (!radiosOk) return unavailable(MESSAGES.radiosUnavailable);
    if ((Number(info?.count) || 0) <= 0) return unavailable(absentReason);
    const on = !airplaneOn && info?.state === 'on';
    if (airplaneOn) return makeEntry(true, on, false, 'Mode avion', MESSAGES.airplaneOn);
    if (access === 'denied-by-user') return makeEntry(true, on, false, 'Non autorisé', MESSAGES.radiosDenied);
    if (access === 'denied-by-system') return makeEntry(true, on, false, 'Non autorisé', MESSAGES.radiosBlocked);
    if (access !== 'allowed') return makeEntry(true, on, false, 'Non autorisé', MESSAGES.radiosUnavailable);
    if (info?.state === 'disabled') return makeEntry(true, on, false, 'Bloqué', MESSAGES.radioDisabled);
    return makeEntry(true, on, true, null, null);
  };

  const airplane = airplaneReady
    ? makeEntry(true, airplaneRaw.on === true, true, null, null)
    : unavailable(MESSAGES.airplaneUnavailable);

  const saverRaw = raw?.energySaver;
  const energySaver = saverRaw?.status === 'ok'
    ? makeEntry(true, saverRaw.on === true, true, null, null)
    : unavailable(MESSAGES.saverUnavailable);

  const dndRaw = raw?.doNotDisturb;
  const doNotDisturb = dndRaw?.status === 'ok'
    ? makeEntry(true, dndRaw.on === true, true, null, null)
    : unavailable(MESSAGES.dndUnavailable);

  return {
    wifi: radio(radios?.wifi, MESSAGES.wifiAbsent),
    bluetooth: radio(radios?.bluetooth, MESSAGES.bluetoothAbsent),
    airplane,
    energySaver,
    doNotDisturb,
  };
}

/** Motif d’un changement refusé, selon le code renvoyé par Windows. */
function actionReason(code, key) {
  switch (code) {
    case 'denied-by-user':
      return MESSAGES.radiosDenied;
    case 'denied-by-system':
      return MESSAGES.radiosBlocked;
    case 'absent':
      return key === 'bluetooth' ? MESSAGES.bluetoothAbsent : MESSAGES.wifiAbsent;
    case 'disabled':
      return MESSAGES.radioDisabled;
    case 'timeout':
      return MESSAGES.noAnswer;
    case 'not-confirmed':
      return MESSAGES.notApplied;
    case 'unsupported':
      if (key === 'airplane') return MESSAGES.airplaneUnavailable;
      if (key === 'energySaver') return MESSAGES.saverUnavailable;
      if (key === 'doNotDisturb') return MESSAGES.dndUnavailable;
      return MESSAGES.radiosUnavailable;
    case 'error':
      return MESSAGES.refused;
    default:
      return MESSAGES.notApplied;
  }
}

/**
 * Contrôle des réglages de Windows.
 * @param {object} [options]
 * @param {(script: string, timeout: number) => Promise<string>} [options.run]  exécute un script Windows PowerShell
 * @param {string} [options.platform]  système visé (remplacé par les tests)
 */
function createSystemControl({ run = runPowerShell, platform = process.platform } = {}) {
  /** État réel des cinq réglages. Ne rejette jamais. */
  async function readState() {
    if (platform !== 'win32') return { ok: true, values: everyKey(() => unavailable(MESSAGES.windowsOnly)) };
    let raw;
    try {
      raw = parsePowerShellOutput(await run(buildScript(), STATE_TIMEOUT));
    } catch (error) {
      const reason = error?.killed ? MESSAGES.noAnswer : MESSAGES.unreadable;
      return { ok: false, reason, values: everyKey(() => unavailable(reason)) };
    }
    return { ok: true, values: interpretSystemState(raw) };
  }

  /**
   * Demande à Windows d’activer ou de désactiver un réglage.
   * Renvoie `{ ok, reason, values }` : `values` est l’état relu dans Windows.
   */
  async function setToggle(key, enabled) {
    if (!SYSTEM_KEYS.includes(key)) return { ok: false, reason: MESSAGES.unknownKey };
    if (typeof enabled !== 'boolean') return { ok: false, reason: MESSAGES.invalidValue };
    if (platform !== 'win32') return { ok: false, reason: MESSAGES.windowsOnly };
    let raw;
    try {
      raw = parsePowerShellOutput(await run(buildScript({ action: 'set', key, on: enabled ? 1 : 0 }), ACTION_TIMEOUT));
    } catch {
      return { ok: false, reason: MESSAGES.noAnswer };
    }
    const values = interpretSystemState(raw);
    const action = raw && typeof raw === 'object' ? raw.action : null;
    if (action && action.ok === true) return { ok: true, reason: null, values };
    const code = typeof action?.code === 'string' ? action.code : 'error';
    return { ok: false, reason: actionReason(code, key), values };
  }

  return { readState, setToggle };
}

const defaultControl = createSystemControl();

function readBattery() {
  if (process.platform !== 'win32') return Promise.resolve({ available: false, reason: 'Windows uniquement.' });
  const script = "$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($null -eq $b) { '{\"available\":false}' } else { @{available=$true; percent=[int]$b.EstimatedChargeRemaining; status=[int]$b.BatteryStatus} | ConvertTo-Json -Compress }";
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

module.exports = {
  readBattery,
  WINDOWS_SETTINGS,
  SYSTEM_KEYS,
  MESSAGES,
  readSystemState: () => defaultControl.readState(),
  setSystemToggle: (key, enabled) => defaultControl.setToggle(key, enabled),
  createSystemControl,
  buildScript,
  powerShellArgs,
  parsePowerShellOutput,
  interpretSystemState,
};
