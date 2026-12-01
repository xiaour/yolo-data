// 自定义下拉选择组件：把原生 <select> 增强为带键盘/滚动行为的弹出列表。
// 模块加载时注册的全局 click/resize/scroll 监听在此处集中管理。
import { icon } from './runtimeIcons.js';

export const customSelectRegistry = new WeakMap();

export function optionText(option) {
  return String(option?.textContent ?? option?.value ?? '').trim();
}

export function customSelectParts(wrapper) {
  return wrapper?.__customSelectParts ?? null;
}

export function closeCustomSelects(except = null) {
  document.querySelectorAll('.ui-select-menu').forEach((menu) => {
    if (menu.__ownerWrapper && !menu.__ownerWrapper.isConnected) {
      menu.remove();
    }
  });
  document.querySelectorAll('.ui-select.is-open').forEach((wrapper) => {
    if (wrapper !== except) {
      wrapper.classList.remove('is-open');
      const parts = customSelectParts(wrapper);
      parts?.trigger?.setAttribute('aria-expanded', 'false');
      parts?.menu?.classList.remove('is-open');
      if (parts?.menu && !wrapper.isConnected) {
        parts.menu.remove();
      }
    }
  });
}

export function positionCustomSelectMenu(wrapper) {
  const parts = customSelectParts(wrapper);
  const { trigger, menu } = parts ?? {};
  if (!trigger || !menu) {
    return;
  }
  const rect = trigger.getBoundingClientRect();
  parts.anchorRect = rect;
  const menuWidth = wrapper.classList.contains('is-icon-only')
    ? Math.max(220, menu.scrollWidth)
    : Math.max(rect.width, menu.scrollWidth, 180);
  const spaceBelow = window.innerHeight - rect.bottom - 10;
  const openUp = spaceBelow < Math.min(menu.scrollHeight, 280) && rect.top > spaceBelow;
  menu.style.width = `${menuWidth}px`;
  if (wrapper.classList.contains('is-icon-only')) {
    menu.style.left = `${Math.max(8, rect.right - menuWidth)}px`;
  } else {
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8))}px`;
  }
  if (openUp) {
    menu.style.top = 'auto';
    menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    menu.classList.add('is-drop-up');
  } else {
    menu.style.top = `${rect.bottom + 6}px`;
    menu.style.bottom = 'auto';
    menu.classList.remove('is-drop-up');
  }
}

export function rebuildCustomSelectMenu(select, wrapper) {
  const { menu } = customSelectParts(wrapper) ?? {};
  if (!menu) {
    return;
  }
  menu.replaceChildren();
  for (const option of select.options) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'ui-select-option';
    item.dataset.value = option.value;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', option.selected ? 'true' : 'false');
    item.disabled = option.disabled;

    const label = document.createElement('span');
    label.className = 'ui-select-option-label';
    label.textContent = optionText(option);
    const check = document.createElement('span');
    check.className = 'ui-select-check';
    check.innerHTML = '<svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg>';
    item.append(label, check);
    item.addEventListener('click', () => {
      if (option.disabled) {
        return;
      }
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      syncCustomSelect(select, wrapper);
      closeCustomSelects();
      wrapper.querySelector('.ui-select-trigger')?.focus();
    });
    menu.append(item);
  }
}

export function syncCustomSelect(select, wrapper) {
  const parts = customSelectParts(wrapper);
  const { trigger, label, menu } = parts ?? {};
  if (!trigger || !menu) {
    return;
  }
  const selected = select.selectedOptions?.[0] ?? select.options[select.selectedIndex];
  if (label) {
    label.textContent = optionText(selected) || '请选择';
  }
  trigger.disabled = Boolean(select.disabled);
  wrapper.classList.toggle('is-disabled', Boolean(select.disabled));
  menu.querySelectorAll('.ui-select-option').forEach((item) => {
    const isSelected = item.dataset.value === select.value;
    item.classList.toggle('is-selected', isSelected);
    item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
  });
}

export function enhanceCustomSelect(select) {
  if (
    !(select instanceof HTMLSelectElement)
    || customSelectRegistry.has(select)
    || select.closest('.ui-select')
  ) {
    return;
  }
  const wrapper = document.createElement('span');
  wrapper.className = 'ui-select';
  if (select.closest('.topbar-icon-btn')) {
    wrapper.classList.add('is-icon-only');
  }
  select.parentNode.insertBefore(wrapper, select);
  wrapper.append(select);
  select.classList.add('ui-select-native');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'ui-select-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const label = document.createElement('span');
  label.className = 'ui-select-label';
  const chevron = document.createElement('span');
  chevron.className = 'ui-select-chevron';
  chevron.innerHTML = icon('chevron-down');
  trigger.append(label, chevron);

  const menu = document.createElement('div');
  menu.className = 'ui-select-menu';
  if (wrapper.classList.contains('is-icon-only')) {
    menu.classList.add('is-icon-only');
  }
  if (select.closest('.theme-breadcrumb')) {
    menu.classList.add('is-theme-menu');
  }
  menu.setAttribute('role', 'listbox');
  wrapper.append(trigger);
  document.body.append(menu);
  menu.__ownerWrapper = wrapper;
  wrapper.__customSelectParts = { trigger, label, menu };

  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    const opening = !wrapper.classList.contains('is-open');
    closeCustomSelects(wrapper);
    wrapper.classList.toggle('is-open', opening);
    menu.classList.toggle('is-open', opening);
    trigger.setAttribute('aria-expanded', opening ? 'true' : 'false');
    if (opening) {
      rebuildCustomSelectMenu(select, wrapper);
      syncCustomSelect(select, wrapper);
      positionCustomSelectMenu(wrapper);
    }
  });
  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeCustomSelects();
    }
  });
  select.addEventListener('change', () => syncCustomSelect(select, wrapper));
  new MutationObserver(() => syncCustomSelect(select, wrapper)).observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled'],
  });

  customSelectRegistry.set(select, wrapper);
  syncCustomSelect(select, wrapper);
}

export function enhanceCustomSelects(root = document) {
  if (root instanceof HTMLSelectElement) {
    enhanceCustomSelect(root);
  }
  root.querySelectorAll?.('select').forEach(enhanceCustomSelect);
}

document.addEventListener('click', () => closeCustomSelects());
window.addEventListener('resize', () => closeCustomSelects());
window.addEventListener('scroll', (event) => {
  // Scrolling a long option list must not dismiss its own popup.
  if (event.target instanceof Element && event.target.closest('.ui-select-menu')) return;
  if (event.target === document) {
    const parts = customSelectParts(document.querySelector('.ui-select.is-open'));
    const rect = parts?.trigger?.getBoundingClientRect();
    const anchor = parts?.anchorRect;
    // The trigger click can follow viewport scrolling before its queued scroll
    // event arrives. Keep the popup if it is already anchored at that position.
    if (rect && anchor && ['top', 'left', 'width', 'height'].every(key => rect[key] === anchor[key])) return;
  }
  closeCustomSelects();
}, true);

