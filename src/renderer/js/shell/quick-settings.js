/**
 * Evolve — Panneau des paramètres rapides.
 *
 * Pilote en temps réel cinq réglages de Windows (Wi-Fi, Bluetooth, mode avion,
 * économie d'énergie, « Ne pas déranger ») : chaque tuile lit l'état réel et
 * demande le changement à l'application de bureau. L'éclairage nocturne, la
 * luminosité et le volume restent purement visuels (propres à Evolve). La
 * batterie est lue depuis Windows.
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
  #toasts;
  #tileEntries = new Map();

  /** @param {HTMLElement} screenFx  calque des effets d'écran */
  /** @param {{ show: (notice: object) => void }} [toasts]  notifications éphémères */
  constructor(screenFx, toasts) {
    const el = h('section', {
      class: 'side-flyout qs glass glass--neon',
      role: 'dialog',
      'aria-label': 'Paramètres rapides',
      tabindex: '-1',
    });
    super('quick-settings', el);

    this.#toasts = toasts ?? null;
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
          h('span', { text: 'Wi-Fi, Bluetooth, mode avion, économie d’énergie et « Ne pas déranger » agissent sur Windows. L’éclairage nocturne, la luminosité et le volume restent propres à Evolve. La batterie est lue depuis le système.' }),
        ),
      ),
    );

    this.#bindEffects(screenFx);
  }

  onOpen({ highlight } = {}) {
    this.el.focus({ preventScroll: true });
    this.#spotlight(highlight);
    this.#refreshBattery();
    this.#refreshState();
  }

  onReopen({ highlight } = {}) {
    this.#spotlight(highlight);
    this.#refreshBattery();
    this.#refreshState();
  }

  onClose() {
    if (this.el.contains(document.activeElement)) document.activeElement.blur();
  }

  // --- Construction ----------------------------------------------------------

  #buildTile({ id, label, on, off }, index) {
    const windows = id !== 'nightLight';
    const glyph = icon(on, 'fill');
    const state = h('span', { class: 'qs-tile__state' });
    const button = h(
      'button',
      { class: 'qs-tile', type: 'button', 'aria-pressed': 'false', dataset: { setting: id }, style: { '--i': String(index) } },
      glyph,
      h('span', { class: 'qs-tile__label' }, h('span', { class: 'qs-tile__name', text: label }), state),
    );
    button.setAttribute('aria-label', windows
      ? `${label} — réglage de Windows piloté par Evolve`
      : `${label} — réglage visuel propre à Evolve`);

    // Miroir Evolve (propagé dans settings.json) : source de vérité d'aria-pressed.
    // Un clic retourne toujours l'état local, même sans Windows (selftest multiplateforme).
    const sync = () => {
      const enabled = Boolean(ui.get(id));
      button.setAttribute('aria-pressed', String(enabled));
      setIcon(glyph, enabled ? on : off, enabled ? 'fill' : 'regular');
      if (!windows) state.textContent = enabled ? 'Evolve activé' : 'Evolve désactivé';
    };
    ui.subscribe(id, sync);
    sync();

    // État réel de Windows : seuls l'accessibilité et le libellé en dépendent.
    const applyEntry = (entry) => {
      const supported = Boolean(entry?.supported);
      const manageable = supported && entry.canSet !== false;
      button.setAttribute('aria-disabled', String(!manageable));
      if (!supported) state.textContent = entry?.reason || 'Indisponible';
      else state.textContent = entry.on ? 'Activé' : 'Désactivé';
    };
    this.#tileEntries.set(id, applyEntry);

    button.addEventListener('click', async () => {
      const next = !Boolean(ui.get(id));
      ui.set(id, next); // bascule locale immédiate
      if (!windows) return; // éclairage nocturne : purement visuel
      const api = systemApi;
      if (!api?.toggle || button.getAttribute('aria-disabled') === 'true') return;
      state.textContent = 'Application…';
      try {
        const result = await api.toggle(id, next);
        if (!result?.ok) this.#notify(id, label, result?.reason || 'Action impossible.', off);
      } catch {
        this.#notify(id, label, 'Action impossible.', off);
      } finally {
        this.#refreshState();
      }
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

  /** Lit l'état réel des réglages Windows et l'applique aux tuiles (sans toucher aux réglages Evolve). */
  async #refreshState() {
    const api = systemApi;
    if (!api?.state) return;
    let report;
    try {
      report = await api.state();
    } catch {
      return;
    }
    if (!report?.ok || !report.values) return;
    for (const [id, applyEntry] of this.#tileEntries) applyEntry(report.values[id]);
  }

  #notify(key, title, message, glyph) {
    if (!this.#toasts) return;
    this.#toasts.show({ key: `qs-${key}`, title, message, glyph });
  }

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
