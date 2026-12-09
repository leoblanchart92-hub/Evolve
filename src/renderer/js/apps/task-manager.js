import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { formatNumber, formatSize } from '../core/format.js';
import { getHardwareSnapshot } from '../core/hardware.js';

const GB = 1024 ** 3;

function metricCard(title, glyph, value, detail, id) {
  return h('article', { class: 'tm-metric', dataset: { metric: id } },
    h('div', { class: 'tm-metric__top' }, icon(glyph, 'duotone'), h('span', { text: title })),
    h('strong', { class: 'tm-metric__value tabular', dataset: { value: id }, text: value }),
    h('span', { class: 'tm-metric__detail', dataset: { detail: id }, text: detail }));
}

export function mountTaskManager(win) {
  const heading = h('header', { class: 'tm-heading' },
    h('div', {}, h('h2', { text: 'Performances et processus' }), h('p', { text: 'Données en direct de cet ordinateur Windows.' })),
    h('button', { class: 'tm-refresh', type: 'button' }, icon('arrow-clockwise'), 'Actualiser'));
  const metrics = h('section', { class: 'tm-metrics', 'aria-label': 'Performances' },
    metricCard('Processeur', 'cpu', '—', 'Lecture du processeur…', 'cpu'),
    metricCard('Mémoire vive', 'memory', '—', 'Lecture de la mémoire…', 'ram'),
    metricCard('Carte graphique', 'graphics-card', '—', 'Lecture du GPU…', 'gpu'));
  const search = h('input', {
    class: 'tm-search', type: 'search', placeholder: 'Rechercher un processus…',
    'aria-label': 'Rechercher un processus', autocomplete: 'off',
  });
  const count = h('span', { class: 'tm-process-count', text: 'Chargement des processus…' });
  const body = h('tbody');
  const table = h('table', { class: 'tm-table' },
    h('thead', {}, h('tr', {},
      h('th', { text: 'Application / processus' }),
      h('th', { text: 'PID' }),
      h('th', { text: 'Processeur' }),
      h('th', { text: 'Mémoire' }))),
    body);
  const processPanel = h('section', { class: 'tm-process-panel' },
    h('header', { class: 'tm-process-panel__head' }, h('h3', { text: 'Processus en cours' }), count),
    h('label', { class: 'tm-search-wrap' }, icon('magnifying-glass'), search),
    h('div', { class: 'tm-table-scroll' }, table));
  const status = h('p', { class: 'tm-status', role: 'status', text: 'Connexion au matériel…' });
  const root = h('div', { class: 'task-manager' }, heading, metrics, processPanel, status);
  win.body.append(root);

  let latest = null;
  let busy = false;
  let destroyed = false;

  function renderProcesses() {
    const query = search.value.trim().toLocaleLowerCase('fr-FR');
    const rows = (latest?.processes || []).filter((item) =>
      (item.name + ' ' + item.title + ' ' + item.pid).toLocaleLowerCase('fr-FR').includes(query));
    body.replaceChildren(...rows.map((item) => h('tr', { class: 'tm-process-row' },
      h('td', {}, h('span', { class: 'tm-process-name', text: item.title || item.name })),
      h('td', { class: 'tabular', text: String(item.pid) }),
      h('td', { class: 'tabular', text: formatNumber(item.cpuPercent || 0, 1) + ' %' }),
      h('td', { class: 'tabular', text: formatSize(item.memoryBytes) }))));
    count.textContent = rows.length + ' / ' + (latest?.processCount || 0) + ' processus';
    if (!rows.length) body.append(h('tr', {}, h('td', { colspan: '4', class: 'tm-empty', text: 'Aucun processus correspondant.' })));
  }

  function renderMetrics(data) {
    const cpu = data.cpu || {};
    const ram = data.ram || {};
    const gpu = data.gpu || {};
    const values = {
      cpu: [formatNumber(cpu.load || 0, 1) + ' %', (cpu.name || 'Processeur') + ' · ' + (cpu.logicalProcessors || 0) + ' threads'],
      ram: [formatNumber(ram.load || 0, 1) + ' %', formatNumber(ram.usedBytes / GB, 2) + ' / ' + formatNumber(ram.totalBytes / GB, 2) + ' Go · ' + formatNumber(ram.freeBytes / GB, 2) + ' Go libres'],
      gpu: [gpu.load == null ? 'N/D' : formatNumber(gpu.load, 1) + ' %',
        gpu.available
          ? gpu.name + (gpu.dedicatedTotalBytes ? ' · VRAM ' + formatNumber((gpu.dedicatedUsedBytes || 0) / GB, 2) + ' / ' + formatNumber(gpu.dedicatedTotalBytes / GB, 2) + ' Go' : ' · VRAM non exposée par le pilote')
          : 'Carte graphique non détectée'],
    };
    for (const [id, pair] of Object.entries(values)) {
      root.querySelector('[data-value="' + id + '"]').textContent = pair[0];
      root.querySelector('[data-detail="' + id + '"]').textContent = pair[1];
    }
  }

  async function refresh() {
    if (busy || destroyed) return;
    busy = true;
    heading.querySelector('button').disabled = true;
    try {
      latest = await getHardwareSnapshot();
      if (!latest) throw new Error('La lecture du matériel nécessite l’application de bureau Evolve.');
      renderMetrics(latest);
      renderProcesses();
      const time = latest.capturedAt ? new Date(latest.capturedAt).toLocaleTimeString('fr-FR') : '';
      status.textContent = 'Mis à jour à ' + time + ' · Actualisation automatique toutes les 2,5 secondes.';
    } catch (error) {
      status.textContent = error?.message || 'Impossible de lire les informations système.';
    } finally {
      busy = false;
      if (!destroyed) heading.querySelector('button').disabled = false;
    }
  }

  heading.querySelector('button').addEventListener('click', refresh);
  search.addEventListener('input', renderProcesses);
  refresh();
  const timer = setInterval(refresh, 2500);
  return {
    destroy() {
      destroyed = true;
      clearInterval(timer);
      root.remove();
    },
  };
}
