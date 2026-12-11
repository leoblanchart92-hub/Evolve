/**
 * Evolve — Panneau des paramètres rapides.
 *
 * Les raccourcis ouvrent les pages de paramètres Windows 11.
 * La batterie est lue depuis Windows ; aucun état système n'est simulé.
 */

import { h } from '../core/dom.js';
import { icon, setIcon } from '../core/icons.js';
import { Flyout } from './flyouts.js';
import { ui, volumeGlyph } from './ui-state.js';
import { systemApi } from '../core/platform.js';

const TILES = [
  { id: 'wifi', label: 'Wi-Fi', on: 'wifi-high', off: 'wifi-slash' },
  { id: 'bluetooth', label: 'Bluetooth', on: 'bluetooth', off: 'bluetooth-slash' },
  { id: 'airplane', label: 'Mode avion', on: 'airplane-tilt', off: 'airplane-tilt' },
  { id: 'energySaver', label: "Économie d'énergie", on: 'leaf', off: 'leaf' },
  { id: 'nightLight', label: 'Éclairage nocturne', on: 'moon', off: 'moon' },
  { id: 'doNotDisturb', label: 'Ne pas déranger', on: 'bell-slash', off: 'bell' },
];

/** Luminosité minimale du curseur : l'écran ne devient jamais illisible. */
const BRIGHTNESS_MIN = 20;

export class QuickSettings extends Flyout {
  #batteryLabel;
  #batteryIcon;
  #batteryStatus;

  /** @param {HTMLElement} screenFx  calque des effets d'écran */
  constructor(screenFx) {
    const el = h('section', {
      class: 'side-flyout qs glass glass--neon',
      role: 'dialog',
      'aria-label': 'Paramètres rapides',
      tabindex: '-1',
    });
    super('quick-settings', el);

    this.#batteryIcon = icon('battery-high', 'fill');
    this.#batteryLabel = h('span', { class: 'tabular', text: 'Batterie : lecture…' });
    this.#batteryStatus = h('span', { class: 'qs__battery-status' });

    el.append(
      h('div', { class: 'qs__tiles', role: 'group', 'aria-label': 'Réglages' }, TILES.map((tile, index) => this.#buildTile(tile, index))),
      h(
        'div',
        { class: 'qs__sliders' },
        this.#buildSlider({
          id: 'brightness',
          label: 'Luminosité',
          min: BRIGHTNESS_MIN,
          glyph: () => (ui.get('brightness') < 55 ? 'sun-dim' : 'sun'),
        }),
        this.#buildSlider({
          id: 'volume',
          label: 'Volume',
          min: 0,
          glyph: () => volumeGlyph(ui.get('volume'), ui.get('muted')),
          onIconClick: () => ui.toggle('muted'),
          iconLabel: 'Activer ou couper le son',
        }),
      ),
      h(
        'footer',
        { class: 'qs__footer' },
        h(
          'div',
          { class: 'qs__battery' },
          this.#batteryIcon,
          this.#batteryLabel,
          this.#batteryStatus,
        ),
        h(
          'p',
          { class: 'qs__note' },
          icon('info', 'fill'),
          h('span', { text: 'Les raccourcis ouvrent les paramètres Windows. La batterie est lue depuis le système.' }),
        ),
      ),
    );

    this.#bindEffects(screenFx);
  }

  onOpen({ highlight } = {}) {
    this.el.focus({ preventScroll: true });
    this.#spotlight(highlight);
    this.#refreshBattery();
  }

  onReopen({ highlight } = {}) {
    this.#spotlight(highlight);
    this.#refreshBattery();
  }

  onClose() {
    if (this.el.contains(document.activeElement)) document.activeElement.blur();
  }

  // --- Construction ----------------------------------------------------------

  #buildTile({ id, label, on, off }, index) {
    const glyph = icon(on, 'fill');
    const state = h('span', { class: 'qs-tile__state' });
    const button = h(
      'button',
      { class: 'qs-tile', type: 'button', 'aria-pressed': 'false', dataset: { setting: id }, style: { '--i': String(index) } },
      glyph,
      h('span', { class: 'qs-tile__label' }, h('span', { class: 'qs-tile__name', text: label }), state),
    );
    button.setAttribute('aria-label', label + ' — réglage local Evolve et paramètres Windows');
    const sync = () => {
      const local = id === 'nightLight' || id === 'doNotDisturb';
      const enabled = local && Boolean(ui.get(id));
      button.setAttribute('aria-pressed', String(enabled));
      setIcon(glyph, enabled ? on : off, enabled ? 'fill' : 'regular');
      state.textContent = local ? (enabled ? 'Evolve activé' : 'Evolve désactivé') : 'Paramètres Windows';
    };
    if (id === 'nightLight' || id === 'doNotDisturb') ui.subscribe(id, sync);
    else sync();
    button.addEventListener('click', async () => {
      if (id === 'nightLight' || id === 'doNotDisturb') ui.toggle(id);

      const api = systemApi;
      if (!api?.openSettings) {
        state.textContent = 'Application Windows requise';
        return;
      }
      state.textContent = 'Ouverture…';
      const opened = await api.openSettings(id);
      state.textContent = opened ? 'Paramètres Windows ouverts' : 'Indisponible';
    });
    return button;
  }

  #buildSlider({ id, label, min, glyph, onIconClick, iconLabel }) {
    const glyphIcon = icon(glyph(), 'fill');
    const iconHolder = onIconClick
      ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': iconLabel, 'data-tip': iconLabel }, glyphIcon)
      : h('span', { class: 'qs-slider__icon' }, glyphIcon);
    if (onIconClick) iconHolder.addEventListener('click', onIconClick);

    const input = h('input', {
      class: 'slider',
      type: 'range',
      min: String(min),
      max: '100',
      step: '1',
      'aria-label': label,
    });
    const value = h('span', { class: 'qs-slider__value tabular' });

    input.addEventListener('input', () => {
      ui.set(id, Number(input.value));
      // Déplacer le curseur du volume réactive le son.
      if (id === 'volume' && ui.get('muted')) ui.set('muted', false);
    });

    const sync = () => {
      const current = ui.get(id);
      const muted = id === 'volume' && ui.get('muted');
      const shown = muted ? 0 : current;
      if (Number(input.value) !== current) input.value = String(current);
      input.style.setProperty('--pct', `${((shown - min) / (100 - min)) * 100}%`);
      input.setAttribute('aria-valuetext', muted ? 'Son coupé' : `${current} %`);
      value.textContent = muted ? 'Muet' : `${current} %`;
      setIcon(glyphIcon, glyph(), 'fill');
    };
    ui.subscribe(id, sync);
    if (id === 'volume') ui.subscribe('muted', sync, { immediate: false });

    return h('div', { class: 'qs-slider', dataset: { setting: id } }, iconHolder, input, value);
  }

  // --- Comportement ----------------------------------------------------------

  async #refreshBattery() {
    const api = systemApi;
    if (!api?.battery) {
      this.#batteryLabel.textContent = 'Batterie indisponible';
      this.#batteryStatus.textContent = '';
      return;
    }
    const result = await api.battery();
    if (!result?.available) {
      this.#batteryLabel.textContent = result?.reason || 'Pas de batterie détectée';
      this.#batteryStatus.textContent = '';
      setIcon(this.#batteryIcon, 'battery-high', 'regular');
      return;
    }
    const percent = result.percent;
    this.#batteryLabel.textContent = `Batterie ${percent} %`;
    this.#batteryStatus.textContent = result.charging ? 'En charge' : 'Sur batterie';
    setIcon(this.#batteryIcon, 'battery-high', 'fill');
  }

  /** Effets d'écran : simples calques visuels au-dessus de l'interface. */
  #bindEffects(screenFx) {
    const dim = h('div', { class: 'screen-fx__dim' });
    const night = h('div', { class: 'screen-fx__night' });
    screenFx.append(dim, night);

    ui.subscribe('brightness', (brightness) => {
      dim.style.opacity = String(((100 - brightness) / (100 - BRIGHTNESS_MIN)) * 0.55);
    });
    ui.subscribe('nightLight', (enabled) => night.classList.toggle('is-on', enabled));
  }

  /** Met brièvement en évidence un réglage (ouverture depuis la recherche). */
  #spotlight(id) {
    if (!id) return;
    const target = this.el.querySelector(`[data-setting="${id}"]`);
    if (!target) return;
    target.classList.remove('is-spotlit');
    void target.offsetWidth; // relance l'animation
    target.classList.add('is-spotlit');
    target.addEventListener('animationend', () => target.classList.remove('is-spotlit'), { once: true });
  }
}
