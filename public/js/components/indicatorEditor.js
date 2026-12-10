export function openLocalIndicatorEditor({
  indicator = null,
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
}) {
  const isEdit = Boolean(indicator);
  const semantic = indicator?.raw?.semanticDefinition ?? {};
  const modal = openModal({
    title: isEdit ? '编辑本地指标' : '新增本地指标',
    wide: true,
    body: `
      <div class="form-grid" id="localIndicatorForm">
        <div class="form-field"><label>指标名称</label><input class="field" id="localIndicatorName" value="${escapeAttr(indicator?.name ?? '')}" /></div>
        <div class="form-field span-2"><label>业务同义词 / 别名</label><input class="field" id="localIndicatorAliases" value="${escapeAttr((semantic.aliases ?? []).join('，'))}" placeholder="用逗号分隔" /><small>用于问题理解时识别不同业务叫法；有歧义的别名会被阻止执行。</small></div>
        <div class="form-field span-2"><label>指标说明</label><textarea class="textarea" id="localIndicatorDescription">${escapeHtml(indicator?.description ?? '')}</textarea></div>
        <div class="form-field span-2 indicator-semantic-binding" data-atomic-field>
          <strong>数据语义绑定</strong>
          <small>指标必须绑定数据集、度量字段、聚合、粒度和可用维度后才能保存并参与问数。</small>
          <div class="form-grid" id="localIndicatorSemanticFields">
            <label class="form-field span-2">业务数据集<select class="select" id="localIndicatorDataset"><option value="">请选择数据集</option>${(state.businessDatasets ?? []).map(item => `<option value="${item.id}"${Number(item.id) === Number(semantic.datasetId) ? ' selected' : ''}>${escapeHtml(item.name)} · ${escapeHtml(item.schemaName)}.${escapeHtml(item.primaryTable)}</option>`).join('')}</select></label>
            <label class="form-field">度量字段<select class="select" id="localIndicatorMetricField"><option value="">请选择字段</option></select></label>
            <label class="form-field">聚合方式<select class="select" id="localIndicatorAggregator">${['SUM','AVG','MIN','MAX','COUNT','COUNT_DISTINCT'].map(value => `<option value="${value}"${(semantic.metrics?.[0]?.aggregator ?? 'SUM') === value ? ' selected' : ''}>${value}</option>`).join('')}</select></label>
            <label class="form-field">计量单位<input class="field" id="localIndicatorUnit" value="${escapeAttr(semantic.metrics?.[0]?.unit ?? '')}" placeholder="例如：元、件、%" /></label>
            <label class="form-field">时间字段<select class="select" id="localIndicatorTimeField"><option value="">请选择时间字段</option></select></label>
            <label class="form-field span-2">数据粒度字段<select class="select" id="localIndicatorGrain" multiple size="4"></select><small>选择唯一记录粒度对应的字段，用于确定一行数据代表什么。</small></label>
            <div class="form-field span-2"><span>允许分析维度（可多选）</span><div class="indicator-dimension-checks" id="localIndicatorDimensions"></div><small>勾选一个或多个维度；不勾选则不开放维度拆解。</small></div>
          </div>
        </div>
        <div class="form-field span-2"><label class="inline-check"><input type="checkbox" id="localIndicatorStatus"${indicator?.status !== 0 ? ' checked' : ''} /><span>启用指标</span></label></div>
      </div>
    `,
    footer: `
      <button class="btn" type="button" data-close-modal>取消</button>
      <button class="btn btn-primary" type="button" id="saveLocalIndicatorBtn">${isEdit ? '保存修改' : '新增指标'}</button>
    `,
  });
  modal.querySelectorAll('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', closeModal);
  });
  const loadFields = async () => {
    const datasetId = modal.querySelector('#localIndicatorDataset').value;
    const fieldControls = ['#localIndicatorMetricField','#localIndicatorTimeField','#localIndicatorGrain'];
    for (const selector of fieldControls) modal.querySelector(selector).innerHTML = '';
    modal.querySelector('#localIndicatorDimensions').replaceChildren();
    if (!datasetId) return;
    try {
      const fields = await api(`/api/business-datasets/${datasetId}/fields`);
      const enabled = fields.filter(field => field.enabled !== false);
      const fill = (selector, list, selected, first) => {
        const control = modal.querySelector(selector);
        control.innerHTML = (first ? `<option value="">${first}</option>` : '') + list.map(field => `<option value="${escapeAttr(field.fieldName)}"${selected.includes(String(field.fieldName)) ? ' selected' : ''}>${escapeHtml(field.displayName || field.fieldName)} · ${escapeHtml(field.fieldName)}</option>`).join('');
      };
      fill('#localIndicatorMetricField', enabled.filter(field => field.role === 'METRIC'), (semantic.metrics ?? []).map(item => item.field), '请选择度量字段');
      fill('#localIndicatorTimeField', enabled.filter(field => field.role === 'TIME'), [semantic.timeField].filter(Boolean), '请选择时间字段');
      fill('#localIndicatorGrain', enabled, semantic.grain ?? [], null);
      const dimensions = modal.querySelector('#localIndicatorDimensions');
      for (const field of enabled.filter(item => ['TIME','DIMENSION'].includes(item.role))) {
        const label = document.createElement('label');
        label.className = 'check-item';
        const input = document.createElement('input');
        input.type = 'checkbox'; input.name = 'allowedDimension'; input.value = field.fieldName;
        input.checked = (semantic.allowedDimensions ?? []).includes(field.fieldName);
        const text = document.createElement('span');
        text.textContent = `${field.displayName || field.fieldName} · ${field.fieldName}`;
        label.append(input, text); dimensions.append(label);
      }
    } catch (error) { toast(`读取数据集字段失败：${error.message}`, 'error'); }
  };
  modal.querySelector('#localIndicatorDataset').addEventListener('change', loadFields);
  if (semantic.datasetId) void loadFields();
  modal.querySelector('#saveLocalIndicatorBtn').addEventListener('click', async (event) => {
    setBusy(event.currentTarget, true, '保存中');
    try {
      const payload = {
        name: modal.querySelector('#localIndicatorName').value.trim(),
        description: modal.querySelector('#localIndicatorDescription').value.trim(),
        status: modal.querySelector('#localIndicatorStatus').checked ? 1 : 0,
        raw: { ...(indicator?.raw ?? {}) },
      };
      {
        const grain = [...modal.querySelector('#localIndicatorGrain').selectedOptions].map(option => option.value);
        const allowedDimensions = [...modal.querySelectorAll('[name="allowedDimension"]:checked')].map(input => input.value);
        const datasetId = Number(modal.querySelector('#localIndicatorDataset').value);
        const metricField = modal.querySelector('#localIndicatorMetricField').value;
        const timeField = modal.querySelector('#localIndicatorTimeField').value;
        if (!datasetId || !metricField || !timeField || !grain.length) throw new Error('请完整选择数据集、度量、时间字段和数据粒度');
        const aliases = modal.querySelector('#localIndicatorAliases').value.split(/[，,、;；\n]+/).map(value => value.trim()).filter(Boolean);
        const unit = modal.querySelector('#localIndicatorUnit').value.trim();
        payload.raw.semanticDefinition = { schemaVersion: 1, datasetId, grain, timeField, aliases,
          metrics: [{ field: metricField, aggregator: modal.querySelector('#localIndicatorAggregator').value, ...(unit ? { unit } : {}) }],
          allowedDimensions };
      }
      await api(isEdit ? `/api/local-indicators/${encodeURIComponent(indicator.id)}` : '/api/local-indicators', {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      toast(isEdit ? '本地指标已更新' : '本地指标已新增');
      closeModal();
      await loadBootstrap(state.currentUser.id);
      renderPage();
    } catch (error) {
      toast(error.message, 'error');
      setBusy(event.currentTarget, false);
    }
  });
}

export function bindLocalIndicatorRows({
  root = document,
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
}) {
  root.querySelectorAll('[data-indicator-edit]').forEach((button) => {
    button.addEventListener('click', () => {
      const indicator = state.indicators.find(
        (item) => String(item.id) === String(button.dataset.indicatorEdit),
      );
      if (!indicator) {
        return;
      }
      openLocalIndicatorEditor({
        indicator,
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
  });
  root.querySelectorAll('[data-indicator-delete]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!window.confirm('确认删除该本地指标？')) {
        return;
      }
      setBusy(button, true, '删除中');
      try {
        await api(`/api/local-indicators/${encodeURIComponent(button.dataset.indicatorDelete)}`, {
          method: 'DELETE',
        });
        toast('本地指标已删除');
        await loadBootstrap(state.currentUser.id);
        renderPage();
      } catch (error) {
        toast(error.message, 'error');
        setBusy(button, false);
      }
    });
  });
}
