// 图标渲染：SVG 图标与 data-icon 批量注水。
import { escapeHtml } from './runtimeFormat.js';
import { ICONS } from './icons.js';

export function icon(name, label = '') {
  return `<span class="icon" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><svg viewBox="0 0 24 24">${ICONS[name] ?? ICONS['circle-alert']}</svg></span>`;
}

export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((element) => {
    element.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[element.dataset.icon] ?? ICONS['circle-alert']}</svg>`;
  });
}

export { ICONS };
