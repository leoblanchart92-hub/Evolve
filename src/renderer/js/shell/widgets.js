/**
 * Evolve — Widgets du bureau : horloge et mesures réelles du matériel.
 * Les valeurs proviennent du système Windows via la passerelle Electron.
 */
import { h } from '../core/dom.js';
import { onTick } from '../core/clock.js';
import { formatDayMonth, formatNumber, formatSeconds, formatTime } from '../core/format.js';
import { getHardwareSnapshot } from '../core/hardware.js';
import { createHardwareWidget } from '../widgets/hardware-widget.js';
import { TIMING } from '../config.js';
import { ui } from './ui-state.js';

const GB = 1024 ** 3;

export class Widgets {
  #timer = 0;
  #cards;
  #request = 0;

  constructor(el) {
    this.el = el;
    const time = h('span', { class: 'tabular' });
    const seconds = h('span', { class: 'clock-widget__seconds tabular' });
    const date = h('p', { class: 'clock-widget__date' });
    el.append(h('section', { class: 'widget clock-widget glass', 'aria-label': 'Horloge et date', style: { '--i': '0' } },
      h('p', { class: 'clock-widget__time' }, time, seconds), date));
    onTick((now) => {
      time.textContent = formatTime(now);
      seconds.textContent = formatSeconds(now);
      date.textContent = formatDayMonth(now);
    });

    const interval = TIMING.hardwareTick;
    this.#cards = {
      cpu: createHardwareWidget({ id: 'cpu', title: 'Processeur', glyph: 'cpu', interval, index: 1 }),
      ram: createHardwareWidget({ id: 'ram', title: 'Mémoire', glyph: 'memory', interval, index: 2 }),
      gpu: createHardwareWidget({ id: 'gpu', title: 'Carte graphique', glyph: 'graphics-card', interval, index: 3 }),
    };
    el.append(this.#cards.cpu.el, this.#cards.ram.el, this.#cards.gpu.el);

    ui.subscribe('widgetsVisible', (visible) => {
      el.classList.toggle('is-hidden', !visible);
      el.inert = !visible;
      this.#setRunning(visible);
    });
    document.addEventListener('visibilitychange', () => {
      this.#setRunning(ui.get('widgetsVisible') && !document.hidden);
    });
  }

  #setRunning(running) {
    clearInterval(this.#timer);
    this.#timer = 0;
    if (!running) return;
    this.#update();
    this.#timer = setInterval(() => this.#update(), TIMING.hardwareTick);
  }

  async #update() {
    const request = ++this.#request;
    try {
      const data = await getHardwareSnapshot();
      if (!data || request !== this.#request) throw new Error('Mesures matérielles indisponibles');
      const cpu = data.cpu || {};
      const ram = data.ram || {};
      const gpu = data.gpu || {};

      this.#cards.cpu.update({
        load: Number.isFinite(cpu.load) ? cpu.load : null,
        primary: Number.isFinite(cpu.load) ? formatNumber(cpu.load, 1) + ' %' : 'Calcul…',
        secondary: (cpu.name || 'Processeur') + ' · ' + (cpu.logicalProcessors || 0) + ' threads',
      });
      this.#cards.ram.update({
        load: Number.isFinite(ram.load) ? ram.load : null,
        primary: formatNumber((ram.usedBytes || 0) / GB, 1) + ' / ' + formatNumber((ram.totalBytes || 0) / GB, 1) + ' Go',
        secondary: formatNumber((ram.freeBytes || 0) / GB, 1) + ' Go disponibles',
      });
      this.#cards.gpu.update({
        load: Number.isFinite(gpu.load) ? gpu.load : null,
        primary: Number.isFinite(gpu.load) ? formatNumber(gpu.load, 1) + ' %' : 'N/D',
        secondary: gpu.available
          ? gpu.name + (gpu.dedicatedTotalBytes
            ? ' · VRAM ' + formatNumber((gpu.dedicatedUsedBytes || 0) / GB, 1) + ' / ' + formatNumber(gpu.dedicatedTotalBytes / GB, 1) + ' Go'
            : ' · données VRAM indisponibles')
          : 'Carte graphique non détectée par Windows',
      });
    } catch {
      if (request !== this.#request) return;
      for (const card of Object.values(this.#cards)) {
        card.update({ load: null, primary: 'Indisponible', secondary: 'Lecture du matériel impossible' });
      }
    }
  }
}
