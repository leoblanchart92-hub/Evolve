'use strict';

/**
 * Evolve — Script de préchargement.
 *
 * Seule passerelle entre l'interface (page web isolée, sans accès à Node.js)
 * et l'application de bureau. Elle n'expose que quelques actions précises :
 * quitter, gérer le plein écran, lire et piloter quelques réglages de Windows
 * (batterie, réseau, énergie, « Ne pas déranger ») et appeler les services
 * d'Evolve par leur nom (voir src/services/). La page n'a aucun accès direct
 * au système de fichiers, au registre ou aux réglages de Windows : chaque
 * demande passe par l'API système restreinte et est contrôlée par le processus
 * principal.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('evolve', {
  isDesktopApp: true,

  /** Mesures réelles du matériel et liste des processus Windows. */
  hardware: {
    snapshot: async () => {
      try { return await ipcRenderer.invoke('evolve:hardware-snapshot'); }
      catch { return null; }
    },
  },

  updates: { check: async () => { try { return await ipcRenderer.invoke('evolve:update-check'); } catch { return { ok:false, message:'Vérification impossible.' }; } }, install: async (url,name) => { try { return await ipcRenderer.invoke('evolve:update-install',String(url),String(name)); } catch { return { ok:false, message:'Téléchargement impossible.' }; } } },

  system: {
    battery: async () => { try { return await ipcRenderer.invoke('evolve:system-battery'); } catch { return { available: false, reason: 'Lecture impossible.' }; } },
    openSettings: async (key) => { try { return await ipcRenderer.invoke('evolve:system-open-settings', String(key)); } catch { return false; } },
    state: async () => { try { return await ipcRenderer.invoke('evolve:system-state'); } catch { return { ok: false, reason: 'Lecture impossible.' }; } },
    toggle: async (key, enabled) => { try { return await ipcRenderer.invoke('evolve:system-toggle', String(key), Boolean(enabled)); } catch { return { ok: false, reason: 'Action impossible.' }; } },
  },

  /** Affiche une page web dans la zone du navigateur Evolve. */
  browser: {
    navigate: async (url) => { try { return await ipcRenderer.invoke('evolve:browser-navigate', String(url)); } catch { return false; } },
    setBounds: (rect) => ipcRenderer.send('evolve:browser-bounds', rect),
  },

  /** Ferme l'application. */
  quit: () => ipcRenderer.send('evolve:quit'),

  /** Bascule entre plein écran et mode fenêtré. */
  toggleFullscreen: () => ipcRenderer.invoke('evolve:toggle-fullscreen'),

  /** Indique si l'application est en plein écran. */
  isFullscreen: () => ipcRenderer.invoke('evolve:is-fullscreen'),

  /**
   * Abonne `callback(estEnPleinÉcran)` aux changements de mode d'affichage.
   * @returns {() => void} fonction de désabonnement
   */
  onFullscreenChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, value) => callback(Boolean(value));
    ipcRenderer.on('evolve:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('evolve:fullscreen-changed', listener);
  },

  /** Services d'Evolve (réglages, consultation des dossiers…), indépendants de l'interface. */
  services: {
    /**
     * Appelle une méthode d'un service. La promesse renvoie toujours
     * `{ ok: true, value }` ou `{ ok: false, code, message }` : elle ne
     * rejette jamais, même si la demande ne peut pas être transmise.
     */
    call: async (service, method, ...args) => {
      try {
        return await ipcRenderer.invoke('evolve:service-call', String(service), String(method), args);
      } catch {
        return { ok: false, code: 'failed', message: "La demande n'a pas pu être transmise." };
      }
    },

    /**
     * Abonne `callback(données)` à un événement d'un service.
     * @returns {() => void} fonction de désabonnement
     */
    on: (service, event, callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, message) => {
        if (message && message.service === service && message.event === event) callback(message.payload);
      };
      ipcRenderer.on('evolve:service-event', listener);
      return () => ipcRenderer.removeListener('evolve:service-event', listener);
    },
  },
});
