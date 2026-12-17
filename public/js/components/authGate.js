// 登录门禁组件：登录页、登录态读取、右上角账号菜单与修改密码弹窗。
// 这里刻意不 import runtime.js，避免与核心运行时形成循环依赖。

const ROLE_LABELS = { ADMIN: '管理员', ANALYST: '分析员' };

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

let gate = { root: null, onAuthenticated: null, toast: null, hydrateIcons: null };
// 引导页模块由 runtime 注入，避免 authGate 反向依赖 runtime 形成循环引用。
let replayGuideHandler = null;
let openMemoryHandler = null;

export function setOpenMemoryHandler(handler) {
  openMemoryHandler = typeof handler === 'function' ? handler : null;
}

export function setReplayGuideHandler(handler) {
  replayGuideHandler = typeof handler === 'function' ? handler : null;
}

export function mountAuthGate(root, options = {}) {
  gate = {
    root,
    onAuthenticated: options.onAuthenticated ?? null,
    toast: options.toast ?? null,
    hydrateIcons: options.hydrateIcons ?? null,
  };
}

export async function readSession() {
  try {
    const response = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
    if (!response.ok) {
      return { authenticated: false, user: null };
    }
    return await response.json();
  } catch {
    return { authenticated: false, user: null };
  }
}

function setAuthChrome(active) {
  document.body.classList.toggle('is-auth', active);
  const menu = document.getElementById('userMenu');
  if (menu && active) {
    menu.hidden = true;
  }
}

function showToast(message) {
  if (typeof gate.toast === 'function') {
    gate.toast(message);
    return;
  }
  const stack = document.getElementById('toastStack');
  const element = document.createElement('div');
  element.className = 'toast';
  element.textContent = message;
  stack.appendChild(element);
  setTimeout(() => element.remove(), 3200);
}

export function showLogin(message = '') {
  if (!gate.root) {
    return;
  }
  setAuthChrome(true);
  gate.root.dataset.page = 'login';
  gate.root.innerHTML = `
    <section class="login-experience">
      <div class="login-atmosphere" aria-hidden="true">
        <span class="login-orbit login-orbit-one"></span>
        <span class="login-orbit login-orbit-two"></span>
        <span class="login-grid"></span>
      </div>
      <div class="login-showcase">
        <a class="login-brand" href="/" aria-label="YOLO Data Agent 首页">
          <span class="login-brand-mark"><img src="/yolo-mark.svg" alt="" /></span>
          <span><strong class="login-brand-name">YOLO Data Agent</strong><small>INTELLIGENCE PLATFORM</small></span>
        </a>
        <div class="login-showcase-copy">
          <span class="login-eyebrow"><i></i> GOVERNED ANALYTICS · AI AGENT</span>
          <h1>AI赋能<br /><em>每个人都是数据分析师</em></h1>
          <p>从指标语义到数据证据，构建可信、可追溯的智能分析体验。</p>
        </div>
        <div class="login-signal" aria-hidden="true">
          <div class="login-signal-head"><span>DATA SIGNAL</span><span>LIVE <i></i></span></div>
          <div class="login-signal-chart"><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b><b></b></div>
          <div class="login-signal-foot"><span>SEMANTIC LAYER</span><span>QUERY → INSIGHT</span><span>AUDIT READY</span></div>
        </div>
        <div class="login-showcase-foot"><span>可信数据 · 清晰洞察 · 全程可审计</span></div>
      </div>
      <div class="login-panel-wrap">
        <form class="login-card" id="loginForm" novalidate>
          <div class="login-mobile-brand"><img src="/yolo-mark.svg" alt="" /><strong>YOLO Data Agent</strong></div>
          <div class="login-form-heading"><h2>登录工作台</h2><p>使用你的账号继续安全访问分析空间。</p></div>
          <label class="login-field">
            <span>用户名</span>
            <div class="login-input-wrap"><span data-icon="user-round" aria-hidden="true"></span><input id="loginUsername" name="username" autocomplete="username" placeholder="请输入用户名" required /></div>
          </label>
          <label class="login-field">
            <span>密码</span>
            <div class="login-input-wrap"><span data-icon="lock-keyhole" aria-hidden="true"></span><input id="loginPassword" name="password" type="password" autocomplete="current-password" placeholder="请输入密码" required /></div>
          </label>
          <p class="login-error" id="loginError" role="alert" hidden></p>
          <button class="btn btn-primary login-submit" type="submit"><span>安全登录</span><span aria-hidden="true">→</span></button>
          <div class="login-security-note"><span data-icon="shield-check" aria-hidden="true"></span> 登录连接已启用安全会话保护</div>
        </form>
        <footer class="login-panel-footer"><span id="loginVersion">VERSION —</span></footer>
      </div>
    </section>
  `;
  gate.hydrateIcons?.(gate.root);
  const form = gate.root.querySelector('#loginForm');
  form.querySelector('#loginUsername').focus();
  const initialError = form.querySelector('#loginError');
  if (message) { initialError.textContent = message; initialError.hidden = false; }
  fetch('/api/version', { headers: { Accept: 'application/json' } })
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => {
      const version = String(payload?.version ?? '').trim();
      const versionLabel = gate.root?.querySelector('#loginVersion');
      if (version && versionLabel) versionLabel.textContent = `VERSION ${version}`;
    })
    .catch(() => {});
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorBox = form.querySelector('#loginError');
    const submit = form.querySelector('.login-submit');
    errorBox.hidden = true;
    submit.disabled = true;
    submit.textContent = '登录中…';
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: form.querySelector('#loginUsername').value.trim(),
          password: form.querySelector('#loginPassword').value,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message ?? `登录失败（${response.status}）`);
      }
      await gate.onAuthenticated?.(payload?.user ?? null);
      setAuthChrome(false);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      submit.disabled = false;
      submit.textContent = '登录';
      form.querySelector('#loginPassword').select();
    }
  });
}

// 任何接口返回 401 时回到登录页，避免停留在半截界面上报错。
export function notifyUnauthorized() {
  if (document.body.classList.contains('is-auth')) {
    return;
  }
  showLogin('登录状态已失效，请重新登录');
}

export async function logout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.reload();
  }
}

function openPasswordDialog() {
  const root = document.getElementById('modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop" data-password-backdrop>
      <form class="modal is-narrow" id="passwordForm" role="dialog" aria-modal="true">
        <header class="modal-head">
          <h2>修改密码</h2>
          <button class="btn btn-quiet btn-icon" type="button" data-close-password aria-label="关闭">×</button>
        </header>
        <div class="modal-body">
          <label class="login-field"><span>当前密码</span>
            <input id="passwordCurrent" type="password" autocomplete="current-password" required /></label>
          <label class="login-field"><span>新密码</span>
            <input id="passwordNext" type="password" autocomplete="new-password" required /></label>
          <label class="login-field"><span>确认新密码</span>
            <input id="passwordConfirm" type="password" autocomplete="new-password" required /></label>
          <p class="login-error" id="passwordError" hidden></p>
        </div>
        <footer class="modal-foot">
          <button class="btn btn-quiet" type="button" data-close-password>取消</button>
          <button class="btn btn-primary" type="submit">保存</button>
        </footer>
      </form>
    </div>
  `;
  const form = root.querySelector('#passwordForm');
  const close = () => {
    root.innerHTML = '';
  };
  root.querySelectorAll('[data-close-password]').forEach((button) => {
    button.addEventListener('click', close);
  });
  root.querySelector('[data-password-backdrop]').addEventListener('click', (event) => {
    if (event.target.dataset.passwordBackdrop !== undefined) {
      close();
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorBox = form.querySelector('#passwordError');
    const next = form.querySelector('#passwordNext').value;
    if (next !== form.querySelector('#passwordConfirm').value) {
      errorBox.textContent = '两次输入的新密码不一致';
      errorBox.hidden = false;
      return;
    }
    errorBox.hidden = true;
    try {
      const response = await fetch('/api/auth/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: form.querySelector('#passwordCurrent').value,
          newPassword: next,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message ?? `修改失败（${response.status}）`);
      }
      close();
      showToast('密码已更新');
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
}

export function renderUserSelect(user) {
  const menu = document.getElementById('userMenu');
  if (!menu || !user) {
    return;
  }
  const role = String(user.role ?? '').toUpperCase();
  const displayName = user.displayName ?? user.username ?? '';
  menu.hidden = false;
  const trigger = menu.querySelector('#userMenuTrigger');
  const panel = menu.querySelector('#userMenuPanel');
  menu.querySelector('#userMenuName').textContent = displayName;
  menu.querySelector('#userMenuAvatar').textContent = String(displayName || '?').slice(0, 1).toUpperCase();
  menu.querySelector('#userMenuDisplay').textContent = `${displayName} · ${user.username ?? ''}`;
  menu.querySelector('#userMenuRole').textContent = ROLE_LABELS[role] ?? '分析员';
  trigger.onclick = (event) => {
    event.stopPropagation();
    panel.hidden = !panel.hidden;
    trigger.setAttribute('aria-expanded', String(!panel.hidden));
  };
  const replayItem = panel.querySelector('[data-action="tour"]');
  if (replayItem) {
    replayItem.onclick = () => {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      replayGuideHandler?.();
    };
  }
  const memoryItem = panel.querySelector('[data-action="memory"]');
  if (memoryItem) {
    memoryItem.onclick = () => {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      openMemoryHandler?.();
    };
  }
  panel.querySelector('[data-action="password"]').onclick = () => {
    panel.hidden = true;
    openPasswordDialog();
  };
  panel.querySelector('[data-action="logout"]').onclick = () => {
    panel.hidden = true;
    logout();
  };
  if (!menu.dataset.bound) {
    menu.dataset.bound = '1';
    document.addEventListener('click', (event) => {
      if (!menu.contains(event.target)) {
        panel.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
      }
    });
  }
}
