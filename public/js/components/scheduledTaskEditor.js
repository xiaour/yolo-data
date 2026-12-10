import { state, api, escapeHtml, escapeAttr, toast, setBusy } from '../core/runtime.js';

const days = ['', '一', '二', '三', '四', '五', '六', '日'];
export function renderScheduledTaskEditor(root, draft = {}, onClose) {
  const schedule = draft.schedule ?? { frequency: 'DAILY', time: '08:00', timeZone: 'Asia/Shanghai', weekdays: [1], dayOfMonth: 1 };
  root.innerHTML = `
    <form class="scheduled-editor" id="scheduledEditor">
      <div class="scheduled-heading"><div><h2>${draft.id ? '编辑定时任务' : '新建定时任务'}</h2><p>每次执行会创建独立问数会话，按你的最新数据权限运行。</p></div></div>
      ${draft.missing?.length ? `<p class="scheduled-notice" role="status">请补充：${escapeHtml(draft.missing.join('；'))}</p>` : ''}
      <div class="form-grid">
        <label class="form-field span-2">任务名称<input class="field" name="title" maxlength="120" required value="${escapeAttr(draft.title ?? '')}" placeholder="例如：每日经营简报" /></label>
        <label class="form-field">执行智能体<select class="select" name="themeId" required>${state.themes.map(theme => `<option value="${theme.id}"${Number(draft.themeId ?? state.selectedThemeId) === Number(theme.id) ? ' selected' : ''}>${escapeHtml(theme.name)}</option>`).join('')}</select></label>
        <label class="form-field">模型<select class="select" name="modelId"></select></label>
        <label class="form-field span-2">执行问题<textarea class="textarea" name="question" rows="4" maxlength="8000" required placeholder="例如：分析昨天核心指标的变化及原因">${escapeHtml(draft.question ?? '')}</textarea><small>“昨天”“上个月”会在每次运行时重新解析。不继承创建时会话的筛选或附件，请写完整。</small></label>
        <label class="form-field">执行周期<select class="select" name="frequency">${[['DAILY', '每天'], ['WEEKLY', '每周'], ['MONTHLY', '每月']].map(([value, label]) => `<option value="${value}"${schedule.frequency === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        <label class="form-field">执行时间<input class="field" type="time" name="time" required value="${escapeAttr(schedule.time)}" /></label>
        <div class="form-field span-2" data-weekdays><span>执行星期</span><div class="scheduled-weekdays">${days.slice(1).map((day, i) => `<label><input type="checkbox" name="weekday" value="${i + 1}"${schedule.weekdays?.includes(i + 1) ? ' checked' : ''} />周${day}</label>`).join('')}</div></div>
        <label class="form-field" data-monthday>每月日期<select class="select" name="dayOfMonth">${[...Array.from({ length: 31 }, (_, i) => i + 1), 'LAST'].map(day => `<option value="${day}"${String(schedule.dayOfMonth) === String(day) ? ' selected' : ''}>${day === 'LAST' ? '最后一天' : day + '日'}</option>`).join('')}</select><small>选择 29–31 日时，不存在该日期的月份跳过。</small></label>
        <label class="form-field">时区<select class="select" name="timeZone"><option value="Asia/Shanghai">北京时间 UTC+08:00</option><option value="UTC"${schedule.timeZone === 'UTC' ? ' selected' : ''}>UTC</option></select></label>
        <label class="scheduled-enabled"><input type="checkbox" name="enabled"${draft.enabled !== false ? ' checked' : ''} />保存后启用</label>
      </div>
      <p class="scheduled-form-error" role="alert" hidden></p>
      <footer class="scheduled-editor-actions"><button class="btn" type="button" data-cancel-task>取消</button><button class="btn btn-primary" type="submit">保存定时任务</button></footer>
    </form>`;
  const form = root.querySelector('form');
  // Match the form bounds instead of assuming a sidebar width. On mobile,
  // keep actions above the actual bottom navigation, including its user menu.
  const actions = form.querySelector('.scheduled-editor-actions');
  const sidebar = document.querySelector('.sidebar');
  const syncActions = () => {
    if (!form.isConnected) { observer.disconnect(); return; }
    const bounds = form.getBoundingClientRect();
    const navBounds = sidebar?.getBoundingClientRect();
    const bottom = navBounds && getComputedStyle(sidebar).position === 'fixed' && navBounds.top > 0
      ? Math.max(0, window.innerHeight - navBounds.top) : 0;
    actions.style.left = bounds.left + 'px';
    actions.style.width = bounds.width + 'px';
    actions.style.bottom = bottom + 'px';
  };
  const observer = new ResizeObserver(syncActions);
  observer.observe(form);
  if (sidebar) observer.observe(sidebar);
  syncActions();
  const frequency = form.elements.frequency;
  const toggle = () => {
    form.querySelector('[data-weekdays]').hidden = frequency.value !== 'WEEKLY';
    form.querySelector('[data-monthday]').hidden = frequency.value !== 'MONTHLY';
  };
  frequency.addEventListener('change', toggle); toggle();
  const updateModels = () => {
    const theme = state.themes.find(item => Number(item.id) === Number(form.elements.themeId.value));
    const models = state.models.filter(model => model.status !== 0 && (!(theme?.modelIds?.length) || theme.modelIds.map(Number).includes(Number(model.id))));
    form.elements.modelId.innerHTML = '<option value="">使用智能体默认模型</option>' + models.map(model => `<option value="${model.id}"${Number(model.id) === Number(draft.modelId) ? ' selected' : ''}>${escapeHtml(model.name ?? model.modelName)}</option>`).join('');
  };
  updateModels(); form.elements.themeId.addEventListener('change', updateModels);
  form.querySelector('[data-cancel-task]').addEventListener('click', onClose);
  const requestKey = crypto.randomUUID();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    const errorBox = form.querySelector('.scheduled-form-error');
    errorBox.hidden = true;
    const input = { title: form.elements.title.value.trim(), question: form.elements.question.value.trim(),
      themeId: Number(form.elements.themeId.value), modelId: Number(form.elements.modelId.value) || null,
      enabled: form.elements.enabled.checked, requestKey,
      schedule: { frequency: frequency.value, time: form.elements.time.value, timeZone: form.elements.timeZone.value,
        weekdays: [...form.querySelectorAll('[name=weekday]:checked')].map(item => Number(item.value)),
        dayOfMonth: form.elements.dayOfMonth.value === 'LAST' ? 'LAST' : Number(form.elements.dayOfMonth.value) } };
    setBusy(button, true, '保存中');
    try {
      await api('/api/scheduled-tasks' + (draft.id ? '/' + draft.id : ''), { method: draft.id ? 'PUT' : 'POST', body: JSON.stringify(input) });
      toast('定时任务已保存'); onClose();
    } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; }
    finally { setBusy(button, false); }
  });
}
