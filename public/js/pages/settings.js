import * as core from '../core/runtime.js';
import { bindSectionTabs, sectionTabsMarkup } from '../components/sectionTabs.js';

const {
  state,
  icon,
  api,
  toast,
  setBusy,
  emptyState,
  navigate,
} = core;

const SYSTEM_ADMIN_TABS = [
  { id: 'settings', label: '系统设置', icon: 'settings' },
  { id: 'growth', label: '质量运营', icon: 'sprout' },
  { id: 'audit', label: '运行审计', icon: 'scroll-text' },
];

async function renderSettingsPage(root) {
  if (state.currentUser?.role !== 'ADMIN') {
    root.innerHTML = `<div class="section-band">${emptyState('系统管理仅对平台管理员开放', 'settings')}</div>`;
    return;
  }

  const requestedTab = new URLSearchParams(window.location.search).get('tab');
  const activeTab = SYSTEM_ADMIN_TABS.some((tab) => tab.id === requestedTab)
    ? requestedTab
    : 'settings';
  const tabs = SYSTEM_ADMIN_TABS.map((tab) => ({
    ...tab,
    route: tab.id === 'settings' ? '/settings' : `/settings?tab=${tab.id}`,
  }));
  root.innerHTML = `
    <div class="page-stack">
      ${sectionTabsMarkup(tabs, activeTab, '系统管理子页面')}
      <div class="page-toolbar">
        <div class="section-head">
          <div><h2>系统管理</h2><p>集中管理平台设置、质量运营与运行审计。</p></div>
        </div>
      </div>
      <div id="systemAdminTabContent"></div>
    </div>
  `;
  bindSectionTabs(root, navigate);
  const content = root.querySelector('#systemAdminTabContent');
  if (activeTab === 'growth') {
    const module = await import('./growth.js');
    await module.renderGrowthPage(content);
  } else if (activeTab === 'audit') {
    const module = await import('./audit.js');
    await module.renderAuditPage(content);
  } else {
    await renderPlatformSettings(content);
  }
}
async function renderPlatformSettings(root) {
  root.innerHTML = '<div class="loading-state"><span class="spinner"></span>正在读取系统设置</div>';
  const settings = await api('/api/settings');
  root.innerHTML = `
    <div class="page-stack">
      <section class="section-band">
        <div class="section-head compact">
          <div>
            <h3>网络搜索</h3>
            <p>控制智能体是否可以使用公开网页搜索。此开关不改变 YOLO 数据源访问权限；内网环境建议保持关闭。</p>
          </div>
          <label class="inline-check"><input id="codexWebSearchEnabled" type="checkbox"${settings.codex?.webSearchEnabled ? ' checked' : ''} /><span>允许 WebSearch（默认关闭）</span></label>
        </div>
        <div class="section-head compact">
          <small id="codexWebSearchStatus" class="muted">${settings.codex?.webSearchEnabled ? '当前：已开启网页搜索' : '当前：已关闭'}</small>
          <button class="btn btn-primary" id="saveCodexWebSearch" type="button">保存设置</button>
        </div>
      </section>
      <section class="section-band">
        <div class="section-head compact">
          <div>
            <h3>记忆管理</h3>
            <p>长期记忆按「用户 × 智能体」隔离沉淀，问数时注入上下文补全默认口径。管理员可在这里查看全部用户的记忆并清理无效条目。</p>
          </div>
          <button class="btn" id="openMemoryBtn" type="button">${icon('library', '查看全部用户记忆')}查看全部用户记忆</button>
        </div>
      </section>
    </div>
  `;

  root.querySelector('#openMemoryBtn').addEventListener('click', () => {
    state.memoryUserId = null;
    navigate('/memory/all');
  });
  root.querySelector('#saveCodexWebSearch').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true, '保存中');
    try {
      const result = await api('/api/settings/codex', { method: 'PUT',
        body: JSON.stringify({ webSearchEnabled: root.querySelector('#codexWebSearchEnabled').checked }) });
      root.querySelector('#codexWebSearchStatus').textContent = result.webSearchEnabled
        ? '当前：已开启网页搜索；仅在问题需要公开网页信息时使用。'
        : '当前：已关闭。';
      toast('网络搜索设置已保存');
    } catch (error) { toast(error.message, 'error'); }
    finally { setBusy(button, false); }
  });
}

export {
  renderSettingsPage,
};
