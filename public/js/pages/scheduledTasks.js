import { state, api, navigate, escapeHtml, escapeAttr, toast, openModal, closeModal, setBusy, renderSafeMarkdown } from '../core/runtime.js';
import { renderScheduledTaskEditor } from '../components/scheduledTaskEditor.js';

let page = 1;
let keyword = '';
let editor = null;
let ownerId = null;
const labels = { RUNNING: '执行中', SUCCESS: '成功', FAILED: '失败', NEEDS_INPUT: '需要补充口径', INTERRUPTED: '已中断' };
const date = value => value ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '—';
function scheduleLabel(schedule) {
  const days = ['', '一', '二', '三', '四', '五', '六', '日'];
  return (schedule.frequency === 'DAILY' ? '每天' : schedule.frequency === 'WEEKLY' ? '每周' + schedule.weekdays.map(day => days[day]).join('、')
    : '每月' + (schedule.dayOfMonth === 'LAST' ? '最后一天' : schedule.dayOfMonth + '日')) + ' ' + schedule.time + (schedule.timeZone === 'UTC' ? ' UTC' : ' 北京时间');
}

async function showRuns(task, runPage = 1) {
  const data = await api(`/api/scheduled-tasks/${task.id}/runs?page=${runPage}`);
  const modal = openModal({ title: task.title + ' · 运行记录', wide: true, body: `
    <div class="scheduled-runs">${data.items.map(run => `<article>
      <div class="scheduled-row"><strong>${labels[run.status] ?? escapeHtml(run.status)}</strong><span>${run.triggerType === 'MANUAL' ? '手动执行' : '定时执行'} · ${date(run.startedAt)}（北京时间）</span></div>
      ${run.error ? `<p class="scheduled-form-error">${escapeHtml(run.error)}</p>` : ''}
      ${run.summary ? `<div class="scheduled-run-summary">${renderSafeMarkdown(run.summary)}</div>` : ''}
      ${run.sessionId ? `<button class="btn btn-small" type="button" data-run-session="${run.sessionId}">打开问数会话与产物</button>` : ''}
    </article>`).join('') || '<p class="muted">还没有运行记录。可以先点击“立即执行”验证。</p>'}</div>
    <div class="scheduled-pagination"><button class="btn" type="button" data-run-prev${runPage <= 1 ? ' disabled' : ''}>上一页</button><span>第 ${runPage} 页 · 共 ${data.total} 条</span><button class="btn" type="button" data-run-next${runPage * 20 >= data.total ? ' disabled' : ''}>下一页</button></div>`,
    footer: '<button class="btn" type="button" data-close-runs>关闭</button>' });
  modal.querySelector('[data-close-runs]').onclick = closeModal;
  for (const button of modal.querySelectorAll('[data-run-session]')) button.onclick = () => { closeModal(); navigate('/?sessionId=' + button.dataset.runSession); };
  modal.querySelector('[data-run-prev]').onclick = () => showRuns(task, runPage - 1).catch(error => toast(error.message, 'error'));
  modal.querySelector('[data-run-next]').onclick = () => showRuns(task, runPage + 1).catch(error => toast(error.message, 'error'));
}

export async function renderScheduledTasksPage(root) {
  if (ownerId !== state.currentUser?.id) { ownerId = state.currentUser?.id; editor = null; page = 1; keyword = ''; }
  if (editor) { renderScheduledTaskEditor(root, editor, () => { editor = null; void renderScheduledTasksPage(root); }); return; }
  const data = await api(`/api/scheduled-tasks?page=${page}&q=${encodeURIComponent(keyword)}`);
  root.innerHTML = `<div class="page-stack scheduled-page">
    <section class="section-band"><div class="scheduled-heading"><div><h2>我的定时任务</h2><p>重复执行问数和分析，结果留在你的运行记录和工作区。</p></div><button class="btn btn-primary" type="button" id="newScheduledTask">新建任务</button></div></section>
    ${data.scheduler?.enabled === false ? '<p class="scheduled-notice">后台调度当前未开启，任务可以保存或立即执行，自动触发需要管理员开启调度。</p>' : ''}
    <section class="scheduled-compose"><h3>用一句话创建任务</h3>
      <p class="muted">例如：每天早上8点分析昨天的核心指标；每周一9:30总结上周变化；每月1号10点生成上月经营报告。</p>
      <label class="form-field">执行智能体<select class="select" id="scheduleTheme">${state.themes.map(theme => `<option value="${theme.id}"${Number(theme.id) === Number(state.selectedThemeId) ? ' selected' : ''}>${escapeHtml(theme.name)}</option>`).join('')}</select></label>
      <textarea class="textarea" id="scheduleNaturalText" rows="2" maxlength="8000" placeholder="告诉我什么时候、需要问数或分析什么"></textarea>
      <div class="scheduled-row"><small>解析后可调整表单，保存后才创建任务。</small><button class="btn" id="interpretScheduledTask" type="button">解析为任务</button></div>
    </section>
    <section class="section-band"><div class="scheduled-toolbar"><form id="taskSearch"><input class="field" aria-label="搜索任务" name="keyword" placeholder="搜索任务名称或问题" value="${escapeAttr(keyword)}" /><button class="btn" type="submit">搜索</button></form><button class="btn" type="button" id="refreshScheduledTasks">刷新</button></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>任务 / 智能体</th><th>执行计划</th><th>下次执行（北京时间）</th><th>状态</th><th>操作</th></tr></thead><tbody>
        ${data.items.map(task => `<tr><td><strong>${escapeHtml(task.title)}</strong><p class="scheduled-question">${escapeHtml(task.question)}</p><small>${escapeHtml(state.themes.find(theme => Number(theme.id) === Number(task.themeId))?.name ?? '智能体不可用')}</small></td>
          <td>${escapeHtml(scheduleLabel(task.schedule))}</td><td>${task.enabled ? date(task.nextRunAt) : '已暂停'}</td><td>${task.running ? '执行中' : task.enabled ? '已启用' : '已暂停'}<br/><small>${labels[task.lastStatus] ?? ''}</small></td>
          <td><div class="scheduled-task-actions"><button class="btn btn-small" type="button" data-task-action="run" data-id="${task.id}"${task.running ? ' disabled' : ''}>立即执行</button><button class="btn btn-quiet btn-small" type="button" data-task-action="runs" data-id="${task.id}">运行记录</button><button class="btn btn-quiet btn-small" type="button" data-task-action="edit" data-id="${task.id}"${task.running ? ' disabled' : ''}>编辑</button><button class="btn btn-quiet btn-small" type="button" data-task-action="toggle" data-id="${task.id}">${task.enabled ? '暂停' : '恢复'}</button><button class="btn btn-quiet btn-small" type="button" data-task-action="delete" data-id="${task.id}">删除</button></div></td></tr>`).join('') || '<tr><td colspan="5">暂无定时任务。使用上面的自然语言描述或点击“新建任务”。</td></tr>'}
      </tbody></table></div><div class="scheduled-pagination"><button class="btn" id="taskPrev"${page <= 1 ? ' disabled' : ''}>上一页</button><span>第 ${page} 页 · 共 ${data.total} 个任务</span><button class="btn" id="taskNext"${page * 20 >= data.total ? ' disabled' : ''}>下一页</button></div>
    </section><p class="muted">服务需保持运行。停机后不会批量补跑历史周期；重新启动时最多执行一次到期任务。暂停只影响后续触发，不中止正在运行的任务。</p>
  </div>`;
  const openEditor = draft => { editor = draft; void renderScheduledTasksPage(root); };
  root.querySelector('#newScheduledTask').onclick = () => openEditor({ themeId: state.selectedThemeId });
  root.querySelector('#interpretScheduledTask').onclick = async event => {
    const button = event.currentTarget; setBusy(button, true, '解析中');
    try {
      const text = root.querySelector('#scheduleNaturalText').value.trim();
      const themeId = Number(root.querySelector('#scheduleTheme').value);
      const draft = await api('/api/scheduled-tasks/interpret', { method: 'POST', body: JSON.stringify({ text, themeId }) });
      if (draft.warning) toast(draft.warning, 'error'); openEditor(draft);
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(button, false); }
  };
  const refresh = () => renderScheduledTasksPage(root).catch(error => toast(error.message, 'error'));
  root.querySelector('#refreshScheduledTasks').onclick = refresh;
  root.querySelector('#taskPrev').onclick = () => { page--; void refresh(); };
  root.querySelector('#taskNext').onclick = () => { page++; void refresh(); };
  root.querySelector('#taskSearch').onsubmit = event => { event.preventDefault(); keyword = event.currentTarget.elements.keyword.value.trim(); page = 1; void refresh(); };
  for (const button of root.querySelectorAll('[data-task-action]')) button.onclick = async () => {
    const task = data.items.find(item => item.id === button.dataset.id);
    const action = button.dataset.taskAction;
    if (action === 'edit') { openEditor(task); return; }
    if (action === 'runs') { await showRuns(task).catch(error => toast(error.message, 'error')); return; }
    if (action === 'delete' && !window.confirm(`删除任务「${task.title}」？已生成的问数会话和产物会保留。`)) return;
    setBusy(button, true);
    try {
      await api('/api/scheduled-tasks/' + task.id + (action === 'run' ? '/run' : action === 'toggle' ? '/status' : ''), {
        method: action === 'run' ? 'POST' : action === 'toggle' ? 'PUT' : 'DELETE',
        ...(action === 'toggle' ? { body: JSON.stringify({ enabled: !task.enabled }) } : {}),
      });
      toast(action === 'run' ? '任务已开始，请刷新运行记录查看结果' : '已更新'); await refresh();
    } catch (error) { toast(error.message, 'error'); } finally { setBusy(button, false); }
  };
}
