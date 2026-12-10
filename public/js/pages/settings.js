import * as core from '../core/runtime.js';

const {
  state,
  icon,
  api,
  toast,
  setBusy,
  loadBootstrap,
  renderPage,
  emptyState,
  escapeHtml,
  navigate,
} = core;

async function renderSettingsPage(root) {
  if (state.currentUser?.role !== 'ADMIN') {
    root.innerHTML = `<div class="section-band">${emptyState('系统设置仅对平台管理员开放', 'settings')}</div>`;
    return;
  }
  root.innerHTML = '<div class="loading-state"><span class="spinner"></span>正在读取系统设置</div>';
  const settings = await api('/api/settings');
  root.innerHTML = `
    <div class="page-stack">
      <div class="section-head">
        <div>
          <h2>系统设置</h2>
          <p>调整平台级数据源和执行策略，保存后立即生效。</p>
        </div>
      </div>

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

  document.getElementById('openMemoryBtn').addEventListener('click', () => {
    state.memoryUserId = null;
    navigate('/memory/all');
  });
  document.getElementById('saveCodexWebSearch').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true, '保存中');
    try {
      const result = await api('/api/settings/codex', { method: 'PUT',
        body: JSON.stringify({ webSearchEnabled: document.getElementById('codexWebSearchEnabled').checked }) });
      document.getElementById('codexWebSearchStatus').textContent = result.webSearchEnabled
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
