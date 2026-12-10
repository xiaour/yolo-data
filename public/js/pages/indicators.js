import * as core from '../core/runtime.js';
import { bindIndicatorManagerRows, openIndicatorDetail } from '../components/indicatorManager.js';
import { bindLocalIndicatorRows, openLocalIndicatorEditor } from '../components/indicatorEditor.js';

const {
  ICONS,
  PAGE_META,
  state,
  icon,
  hydrateIcons,
  customSelectRegistry,
  optionText,
  customSelectParts,
  closeCustomSelects,
  positionCustomSelectMenu,
  rebuildCustomSelectMenu,
  syncCustomSelect,
  enhanceCustomSelect,
  enhanceCustomSelects,
  escapeHtml,
  escapeAttr,
  parseJson,
  formatNumber,
  formatPresentationText,
  formatPresentationCell,
  presentationChartValue,
  formatDurationSeconds,
  formatDate,
  formatTemporalValue,
  isTemporalColumn,
  formatSessionTime,
  initials,
  api,
  streamApi,
  toast,
  openModal,
  closeModal,
  setBusy,
  getUserDisplay,
  getTheme,
  hideThemeBreadcrumb,
  syncThemeBreadcrumb,
  formatModelName,
  formatSourceMode,
  formatProvenance,
  renderRuntime,
  renderUserSelect,
  setActivePage,
  loadBootstrap,
  renderPage,
  emptyState,
  clearSidebarSessions,
  updateWorkspaceChrome,
  setWorkspaceDrawer,
  navigate,
  registerQueryHooks,
  renderSafeMarkdown,
  visibleExecutionStages,
} = core;

async function renderIndicatorsPage(root) {
  root.innerHTML = `<div class="page-stack"><div class="loading-state"><span class="spinner"></span>正在读取指标目录</div></div>`;
  const keyword = '';
  const data = await api(`/api/indicators?themeId=${state.indicatorThemeId ?? ''}&keyword=${encodeURIComponent(keyword)}&limit=1000`);
  state.indicators = data.items ?? [];
  state.localIndicatorMode = data.localMode === true;
  const themeOptions = `<option value=""${state.indicatorThemeId ? '' : ' selected'}>全部主题</option>${state.themes.map((theme) => (
    `<option value="${theme.id}"${String(theme.id) === String(state.indicatorThemeId) ? ' selected' : ''}>${escapeHtml(theme.name)}</option>`
  )).join('')}`;
  const dimensionCount = state.indicators.reduce(
    (sum, indicator) => sum + Number(indicator.dimensions?.length ?? 0),
    0,
  );
  root.innerHTML = `
    <div class="page-stack">
      <section class="section-band">
        <div class="summary-grid indicator-stats">
          <div class="summary-cell"><span>指标总数</span><strong>${state.indicators.length}</strong></div>
          <div class="summary-cell"><span>已绑定数据集</span><strong>${state.indicators.filter(indicator => indicator.raw?.semanticDefinition?.schemaVersion === 1).length}</strong></div>
          <div class="summary-cell"><span>维度覆盖</span><strong>${dimensionCount}<small>类</small></strong></div>
        </div>
        <div class="toolbar indicator-toolbar">
          <div class="grow"><input class="field" id="indicatorKeyword" placeholder="搜索指标名称或说明" /></div>
          <select class="select" id="indicatorThemeFilter" style="max-width:210px">${themeOptions}</select>
          <button class="btn" id="indicatorSearchBtn" type="button">搜索</button>
          ${state.currentUser.role === 'ADMIN' && !state.localIndicatorMode ? `
            <button class="btn btn-quiet" id="syncIndicatorsBtn" type="button">刷新连接</button>
          ` : ''}
          ${state.currentUser.role === 'ADMIN' && state.localIndicatorMode ? `
            <button class="btn btn-primary" id="addIndicatorBtn" type="button">新增指标</button>
          ` : ''}
        </div>
      </section>
      <section>
        ${renderIndicatorTable(state.indicators)}
      </section>
    </div>
  `;

  document.getElementById('indicatorThemeFilter').addEventListener('change', (event) => {
    state.indicatorThemeId = event.target.value;
    renderPage();
  });
  document.getElementById('indicatorSearchBtn').addEventListener('click', searchIndicators);
  document.getElementById('indicatorKeyword').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      searchIndicators();
    }
  });
  document.getElementById('syncIndicatorsBtn')?.addEventListener('click', async (event) => {
    setBusy(event.currentTarget, true, '检查中');
    try {
      const result = await api('/api/indicators/sync', { method: 'POST' });
      if (result.disabled) {
        toast('指标平台匹配已停用，未执行同步');
      } else if (result.skipped) {
        toast(result.message ?? '指标平台未接入，已跳过同步');
      } else {
        toast(`指标平台连接正常，共 ${result.indicators} 个指标`);
      }
      await loadBootstrap(state.currentUser.id);
      renderPage();
    } catch (error) {
      toast(error.message, 'error');
      setBusy(event.currentTarget, false);
    }
  });
  document.getElementById('addIndicatorBtn')?.addEventListener('click', () => {
    openLocalIndicatorEditor({
      api,
      toast,
      openModal,
      closeModal,
      setBusy,
      escapeHtml,
      escapeAttr,
      loadBootstrap,
      renderPage,
      state,
    });
  });
  bindIndicatorRows();
}

async function searchIndicators() {
  const keyword = document.getElementById('indicatorKeyword').value.trim();
  const data = await api(`/api/indicators?themeId=${state.indicatorThemeId ?? ''}&keyword=${encodeURIComponent(keyword)}&limit=1000`);
  state.indicators = data.items ?? [];
  state.localIndicatorMode = data.localMode === true;
  document.querySelector('.page-stack > section:last-child').innerHTML = renderIndicatorTable(state.indicators);
  bindIndicatorRows();
}

function renderIndicatorTable(indicators) {
  if (!indicators.length) {
    return `<div class="section-band">${emptyState(state.localIndicatorMode ? '暂无本地指标，点击“新增指标”开始维护' : '当前主题和权限范围内没有指标', 'library')}</div>`;
  }
  return `
    <div class="data-table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>指标名称</th><th>度量字段</th><th>维度数</th><th>可用主题</th><th></th></tr>
        </thead>
        <tbody>
          ${indicators.map((indicator) => {
            const attachedThemes = state.themes.filter((theme) => (
              (theme.indicatorIds ?? []).map(String).includes(String(indicator.id))
            ));
            return `
              <tr>
                <td><strong>${escapeHtml(indicator.name)}</strong></td>
                <td>${escapeHtml(indicator.metrics?.[0]?.metricBizName ?? '-')}</td>
                <td>${indicator.dimensions?.length ?? 0}</td>
                <td>${attachedThemes.length ? attachedThemes.map((theme) => escapeHtml(theme.name)).join(' · ') : '<span class="muted">未挂主题</span>'}</td>
                <td>
                  <button class="btn btn-quiet btn-small" data-indicator-detail="${escapeAttr(indicator.id)}" type="button">详情</button>
                  ${state.currentUser.role === 'ADMIN' && state.localIndicatorMode ? `<button class="btn btn-quiet btn-small" data-indicator-edit="${escapeAttr(indicator.id)}" type="button">编辑</button><button class="btn btn-quiet btn-small" data-indicator-delete="${escapeAttr(indicator.id)}" type="button">删除</button>` : ''}
                  ${state.currentUser.role === 'ADMIN' ? `<button class="btn btn-quiet btn-small" data-indicator-manage="${escapeAttr(indicator.id)}" type="button">管理</button>` : ''}
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function bindIndicatorRows() {
  document.querySelectorAll('[data-indicator-detail]').forEach((button) => {
    button.addEventListener('click', async () => {
      setBusy(button, true);
      try {
        const detail = await api(`/api/indicators/${encodeURIComponent(button.dataset.indicatorDetail)}/detail?themeId=${state.indicatorThemeId ?? ''}`);
        const indicator = detail.indicator ?? detail.cached ?? {};
        openIndicatorDetail({
          indicator,
          detail,
          openModal,
          escapeHtml,
        });
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        setBusy(button, false);
      }
    });
  });
  bindIndicatorManagerRows({
    state,
    api,
    toast,
    openModal,
    closeModal,
    setBusy,
    escapeHtml,
    loadBootstrap,
    renderPage,
  });
  if (state.localIndicatorMode && state.currentUser.role === 'ADMIN') {
    bindLocalIndicatorRows({
      state,
      api,
      toast,
      openModal,
      closeModal,
      setBusy,
      escapeHtml,
      escapeAttr,
      loadBootstrap,
      renderPage,
    });
  }
}



export {
  renderIndicatorsPage,
  searchIndicators,
  renderIndicatorTable,
  bindIndicatorRows,
};
