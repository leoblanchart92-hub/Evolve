/**
 * Evolve — Correspondance entre le type d'une application (data/apps.js) et
 * la fonction qui construit le contenu de sa fenêtre.
 */

import { mountExplorer } from './explorer.js';
import { mountBrowser } from './browser.js';
import { mountSettings } from './settings.js';
import { mountPlaceholder } from './placeholder.js';
import { mountTaskManager } from './task-manager.js';

const MOUNTERS = Object.freeze({
  explorer: mountExplorer,
  browser: mountBrowser,
  settings: mountSettings,
  taskManager: mountTaskManager,
  placeholder: mountPlaceholder,
});

/**
 * @param {string} kind
 * @returns {(win: object, params: any, shell: object) => object|null}
 */
export function mounterFor(kind) {
  return MOUNTERS[kind] ?? mountPlaceholder;
}
