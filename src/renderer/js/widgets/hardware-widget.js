/**
 * Evolve — Widget matériel : jauge circulaire et historique des mesures réelles.
 */
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { Sparkline } from './sparkline.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RADIUS = 27;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function circle(className) {
  const node = document.createElementNS(SVG_NS, 'circle');
  node.setAttribute('class', className);
  node.setAttribute('cx', '32');
  node.setAttribute('cy', '32');
  node.setAttribute('r', String(RADIUS));
  return node;
}

export function createHardwareWidget({ id, title, glyph, interval, index = 0, history = [] }) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  const value = circle('hw__gauge-value');
  value.setAttribute('stroke', 'url(#grad-gauge)');
  value.setAttribute('stroke-dasharray', CIRCUMFERENCE.toFixed(2));
  value.setAttribute('stroke-dashoffset', CIRCUMFERENCE.toFixed(2));
  svg.append(circle('hw__gauge-track'), value);

  const percent = h('span', { class: 'tabular', text: '—' });
  const primary = h('p', { class: 'hw__primary tabular', text: 'Lecture…' });
  const secondary = h('p', { class: 'hw__secondary' });
  const sparkline = new Sparkline({ interval, history });
  const el = h('section', {
    class: 'widget hw glass',
    'aria-label': title + ' (mesures réelles)',
    dataset: { metric: id },
    style: { '--i': String(index) },
  },
  h('header', { class: 'hw__head' },
    icon(glyph, 'duotone'),
    h('h2', { class: 'hw__title', text: title }),
    h('span', { class: 'chip chip--live', text: 'EN DIRECT', 'data-tip': 'Mesures lues sur cet ordinateur Windows' })),
  h('div', { class: 'hw__gauge' }, svg, h('div', { class: 'hw__percent' }, percent, h('small', { text: '%' }))),
  h('div', { class: 'hw__details' }, primary, secondary),
  sparkline.el);

  return {
    el,
    update({ load, primary: primaryText, secondary: secondaryText }) {
      const valid = Number.isFinite(load);
      const ratio = valid ? Math.min(Math.max(load, 0), 100) / 100 : 0;
      value.setAttribute('stroke-dashoffset', (CIRCUMFERENCE * (1 - ratio)).toFixed(2));
      percent.textContent = valid ? String(Math.round(load)) : '—';
      primary.textContent = primaryText;
      secondary.textContent = secondaryText;
      if (valid) sparkline.push(load);
    },
  };
}
