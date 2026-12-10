export function openIndicatorDetail({
  indicator,
  detail,
  openModal,
  escapeHtml,
}) {
  openModal({
    title: indicator.name ?? '指标详情',
    wide: true,
    body: `
      <div class="detail-grid">
        <div class="detail-item"><span>关联模型</span><strong>${escapeHtml((indicator.models ?? []).map((model) => model.modelName).join('、') || '-')}</strong></div>
        <div class="detail-item span-2"><span>指标说明</span><p>${escapeHtml(indicator.description ?? '-')}</p></div>
      </div>
      <div class="section-head" style="margin-top:22px"><div><h3>指标与维度</h3><p>智能体只允许使用下列语义字段。</p></div></div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead><tr><th>指标名称</th><th>度量字段</th><th>聚合方式</th></tr></thead>
          <tbody>
            ${(detail.metrics ?? []).map((metric) => `<tr><td>${escapeHtml(metric.metricName ?? metric.name)}</td><td class="mono">${escapeHtml(metric.metricBizName ?? metric.field ?? '-')}</td><td>${escapeHtml(metric.aggregator ?? '-')}</td></tr>`).join('') || '<tr><td colspan="3">无</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="section-head" style="margin-top:22px"><div><h3>可用维度</h3></div></div>
      <div class="check-grid">
        ${(detail.dimensions ?? indicator.dimensions ?? []).map((dimension) => `<div class="check-item"><span>${escapeHtml(dimension.dimensionName ?? dimension.name)}</span></div>`).join('') || '<div class="muted">无</div>'}
      </div>
    `,
  });
}

export function openIndicatorManager({
  indicator,
  themes,
  api,
  toast,
  openModal,
  closeModal,
  setBusy,
  escapeHtml,
  loadBootstrap,
  renderPage,
  state,
}) {
  const selectedThemeIds = new Set(
    themes
      .filter((theme) => (theme.indicatorIds ?? []).map(String).includes(String(indicator.id)))
      .map((theme) => String(theme.id)),
  );
  const modal = openModal({
    title: '指标管理',
    wide: true,
    body: `
      <div class="indicator-manage-head">
        <div><strong>${escapeHtml(indicator.name)}</strong></div>
      </div>
      <div class="form-field" style="margin-top:16px">
        <label>挂载主题</label>
        <div class="check-grid">
          ${themes.map((theme) => `
            <label class="check-item">
              <input type="checkbox" name="indicatorTheme" value="${theme.id}"${selectedThemeIds.has(String(theme.id)) ? ' checked' : ''} />
              <span><strong>${escapeHtml(theme.name)}</strong><small>${escapeHtml(theme.description || '')}</small></span>
            </label>
          `).join('') || '<div class="muted">暂无可用主题</div>'}
        </div>
      </div>
      <p class="muted" style="margin:14px 0 0">这里只管理指标与主题的挂载关系；指标定义在本地指标管理中维护。</p>
    `,
    footer: `
      <button class="btn" type="button" data-close-modal>取消</button>
      <button class="btn btn-primary" type="button" id="saveIndicatorManagerBtn">保存挂载关系</button>
    `,
  });
  modal.querySelectorAll('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', closeModal);
  });
  modal.querySelector('#saveIndicatorManagerBtn').addEventListener('click', async (event) => {
    setBusy(event.currentTarget, true, '保存中');
    try {
      const selected = new Set(
        [...modal.querySelectorAll('[name="indicatorTheme"]:checked')]
          .map((input) => String(input.value)),
      );
      await api(`/api/indicators/${encodeURIComponent(indicator.id)}/themes`, {
        method: 'PUT',
        body: JSON.stringify({ themeIds: [...selected].map(Number) }),
      });
      toast('指标挂载关系已更新');
      closeModal();
      await loadBootstrap(state.currentUser.id);
      renderPage();
    } catch (error) {
      toast(error.message, 'error');
      setBusy(event.currentTarget, false);
    }
  });
}

export function bindIndicatorManagerRows({
  root = document,
  state,
  api,
  toast,
  openModal,
  closeModal,
  setBusy,
  escapeHtml,
  loadBootstrap,
  renderPage,
}) {
  root.querySelectorAll('[data-indicator-manage]').forEach((button) => {
    button.addEventListener('click', () => {
      const indicator = state.indicators.find(
        (item) => String(item.id) === String(button.dataset.indicatorManage),
      );
      if (!indicator) {
        return;
      }
      openIndicatorManager({
        indicator,
        themes: state.themes,
        api,
        toast,
        openModal,
        closeModal,
        setBusy,
        escapeHtml,
        loadBootstrap,
        renderPage,
        state,
      });
    });
  });
}
