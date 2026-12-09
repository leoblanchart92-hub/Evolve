/**
 * Accès contrôlé aux mesures système fournies par le processus principal.
 * Le reste de l'interface ne manipule jamais directement la passerelle Electron.
 */
export async function getHardwareSnapshot() {
  try {
    const host = globalThis.evolve;
    if (!host?.hardware?.snapshot) return null;
    return await host.hardware.snapshot();
  } catch {
    return null;
  }
}
