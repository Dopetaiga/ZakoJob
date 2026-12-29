import {
  CAPABILITY_LEVEL_SPECS,
  FOUR_CAPABILITY_DIMENSIONS,
  buildUniversalAgentConnectPrompt,
  detectBrowserTimeZone,
  evaluateAgentCapabilityReport,
  resolveSetupMode,
  type AgentCapabilityInput,
  type InstanceRuntimeMode,
} from './agent-capability.ts';
import { REPO_URL } from './repository.ts';

const CAPABILITY_EXAMPLE_CASES: ReadonlyArray<{
  id: string;
  title: string;
  input: AgentCapabilityInput;
}> = [
  {
    id: 'unconnected',
    title: '示例 1 · 未接入',
    input: {
      instanceMode: 'indexeddb',
      mailSource: 'none',
      trigger: 'none',
      boardConnection: 'none',
      policy: 'manual_only',
      verified: { deployedManualBoard: true },
    },
  },
  {
    id: 'background-prefill',
    title: '示例 2 · 后台仅预填',
    input: {
      instanceMode: 'indexeddb',
      mailSource: 'dedicated_inbox',
      trigger: 'incoming_mail',
      boardConnection: 'prefill_link',
      policy: 'confirm_each',
      verified: { deployedManualBoard: true, prefillConfirmed: true },
    },
  },
  {
    id: 'direct-write-skip-prefill',
    title: '示例 3 · 直写跳过预填',
    input: {
      instanceMode: 'sites',
      mailSource: 'manual',
      trigger: 'manual',
      boardConnection: 'http_api',
      policy: 'confirm_each',
      hostCanGuaranteeConfirmation: true,
      verified: {
        deployedManualBoard: true,
        prefillConfirmed: false,
        directRead: true,
        directWriteReadback: true,
      },
    },
  },
  {
    id: 'verified-confirm-each',
    title: '示例 4 · 已验证 L5 但要求确认',
    input: {
      instanceMode: 'sites',
      mailSource: 'dedicated_inbox',
      trigger: 'incoming_mail',
      boardConnection: 'native_mcp',
      policy: 'confirm_each',
      hostCanGuaranteeConfirmation: true,
      verified: {
        deployedManualBoard: true,
        directRead: true,
        directWriteReadback: true,
        unattendedSync: true,
      },
    },
  },
  {
    id: 'local-online-required',
    title: '示例 5 · 本机定时（设备需常开）',
    input: {
      instanceMode: 'sites',
      mailSource: 'authorized_mailbox',
      trigger: 'local_poll',
      boardConnection: 'generic_mcp',
      policy: 'auto',
      verified: {
        deployedManualBoard: true,
        directRead: true,
        directWriteReadback: true,
        unattendedSync: true,
        requiresDeviceOnline: true,
      },
    },
  },
  {
    id: 'auth-invalidated',
    title: '示例 6 · 授权失效 / 换实例',
    input: {
      instanceMode: 'sites',
      mailSource: 'dedicated_inbox',
      trigger: 'incoming_mail',
      boardConnection: 'http_api',
      policy: 'auto',
      authState: 'expired',
      verified: {
        deployedManualBoard: true,
        directRead: true,
        directWriteReadback: true,
        unattendedSync: true,
      },
    },
  },
];

export interface CopyablePrompt {
  id: 'install' | 'update' | 'connect' | 'local-commands';
  title: string;
  badge: string;
  badgeTone?: 'accent' | 'green';
  description: string;
  text: string;
  buttonLabel: string;
  mono?: boolean;
}

const SETUP_PROMPTS: Record<Exclude<CopyablePrompt['id'], 'connect'>, CopyablePrompt> = {
  install: {
    id: 'install',
    title: '首次安装 / 部署',
    badge: '推荐复制',
    badgeTone: 'accent',
    description:
      '把下面的一句话发给任意 AI Agent。需求明确时直接执行，否则最多用 2 个通俗问题确认运行方式。',
    text: `请帮我安装或部署 ZakoJob（${REPO_URL}）。如我提供了分支或提交，请完整保留并从该版本读取 AGENTS.md 和 docs/agent-setup.md。自查本机、静态站点或私有 D1 能力，最多问 2 个通俗问题确认运行方式，再按授权启动或部署，告诉我访问地址、数据保存位置和后续更新方法。`,
    buttonLabel: '复制安装指令',
  },
  update: {
    id: 'update',
    title: '拉取更新（同源续用）',
    badge: '同源续用',
    badgeTone: 'green',
    description:
      '版本升级时发送下面这句。本机与静态版仅在同一浏览器配置、同源（协议、主机、端口一致）且未清理站点数据时可继续读取原本地记录，重要数据建议先导出 JSON 备份；私有 D1 版需复用原站点实例。',
    text: '请按我指定的分支或提交更新 ZakoJob。先从同版本读取 AGENTS.md 和 docs/agent-setup.md。沿用原实例，本机固定 http://localhost:5173，静态版同源更新 npm run build 产物，私有 D1 站点先执行 npm run sites:sync -- --dry-run --json 检查备份和迁移要求。仅按授权发布，保留原数据和已验证的连接。',
    buttonLabel: '复制更新指令',
  },
  'local-commands': {
    id: 'local-commands',
    title: '本机终端启动命令（Node.js 22.12+）',
    badge: '默认主线',
    description:
      '以下命令用于默认分支。指定分支时在 clone 后加 --branch 和完整分支名。固定使用 http://localhost:5173，dev 与 preview 占用同一端口。',
    text: [
      `git clone ${REPO_URL}.git`,
      'cd ZakoJob',
      'npm ci',
      'npm run dev',
    ].join('\n'),
    buttonLabel: '复制启动命令',
    mono: true,
  },
};

const SETUP_ENVIRONMENTS = {
  indexeddb: {
    badge: '静态版 · 人工预填',
    description: '岗位和手填邀请保存在当前浏览器的 IndexedDB。助手可生成预填链接，由你在同一浏览器核对并保存。无需接口或密钥。改期请编辑原面试，邀请资料和原文请在网页手动补充。',
  },
  sites: {
    badge: '私有站点 · D1',
    description: '用站主账号登录原站点。按实测选择原生 MCP、通用 MCP、受限 HTTP 接口或人工预填。仅在专属身份和提交环境可核实时，站主可在「设置 → 隐私」分别允许保存邀请资料、邮件原文。两项默认关闭。',
  },
  unknown: {
    badge: '待识别环境',
    description: '请先核对安装记录与构建方式。静态版使用当前浏览器，私有站点使用本站 D1。未知平台也可用手动提供的通知生成预填，确认实例前只提供建议，不直写。',
  },
} satisfies Record<InstanceRuntimeMode, { badge: string; description: string }>;

function createConnectionCard(mode: InstanceRuntimeMode): HTMLElement {
  const card = createCopyCard({
    id: 'connect',
    title: '连接 AI 助手',
    ...SETUP_ENVIRONMENTS[mode],
    badgeTone: 'accent',
    text: buildUniversalAgentConnectPrompt({
      mode,
      boardUrl: mode === 'indexeddb' ? new URL('./', window.location.href).href : null,
      deviceTimeZone: detectBrowserTimeZone(),
    }),
    buttonLabel: '复制连接指令',
  });
  card.dataset.instanceMode = mode;
  return card;
}

export async function copyPromptText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // A restricted context may reject even reading navigator.clipboard.
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const prevFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.append(textarea);

  let copied = false;
  try {
    if (typeof textarea.focus === 'function') textarea.focus();
    if (typeof textarea.select === 'function') textarea.select();
    copied =
      typeof document.execCommand === 'function' &&
      document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    prevFocused?.focus?.({ preventScroll: true });
  }
  return copied;
}

function selectElementText(element: HTMLElement): boolean {
  try {
    const selection = window.getSelection();
    if (!selection) return false;
    selection.selectAllChildren(element);
    return selection.toString() === element.textContent;
  } catch {
    return false;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createCopyCard(item: CopyablePrompt): HTMLElement {
  const card = el('article', 'zj-setup-card');
  card.dataset.promptId = item.id;

  const head = el('div', 'zj-setup-card-head');
  const title = el('h3', undefined, item.title);
  const badgeClass =
    item.badgeTone === 'accent'
      ? 'zj-setup-badge is-accent'
      : item.badgeTone === 'green'
        ? 'zj-setup-badge is-green'
        : 'zj-setup-badge';
  const badge = el('span', badgeClass, item.badge);
  head.append(title, badge);

  const desc = el('p', undefined, item.description);

  const pre = el(
    'pre',
    item.mono ? 'zj-setup-code zj-setup-code-mono' : 'zj-setup-code',
  );
  const code = el('code', undefined, item.text);
  pre.append(code);

  const foot = el('div', 'zj-setup-card-foot');
  const btn = el('button', 'zj-setup-btn', item.buttonLabel);
  btn.type = 'button';
  btn.dataset.copyPrompt = item.id;

  const status = el('span', 'zj-setup-copy-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  btn.addEventListener('click', async () => {
    const ok = await copyPromptText(item.text);
    if (ok) {
      status.className = 'zj-setup-copy-status';
      status.textContent = '已复制，可直接粘贴发给 AI 或终端';
      btn.focus?.({ preventScroll: true });
    } else {
      btn.focus?.({ preventScroll: true });
      status.className = 'zj-setup-copy-status is-warn';
      status.textContent = selectElementText(code)
        ? '无法访问剪贴板，已帮你选中上方内容，请按 Ctrl+C 或 ⌘C 复制。'
        : '无法访问剪贴板，请手动选中上方内容复制。';
    }
  });

  foot.append(btn, status);
  card.append(head, desc, pre, foot);
  return card;
}

export function mountSetupPage(container: HTMLElement, buildMode?: string): void {
  const mode = resolveSetupMode(buildMode);
  const shell = el('div', 'zj-setup-shell');

  // Topbar
  const topbar = el('header', 'zj-setup-topbar');
  const topbarInner = el('div', 'zj-setup-topbar-inner');

  const brandWrap = el('div', 'zj-setup-brand-wrap');
  const avatar = el('img', 'zj-setup-avatar');
  avatar.src = './icons/job-192.png';
  avatar.alt = '';
  const brandText = el('div', 'zj-setup-brand-text');
  const brand = el('span', 'zj-setup-brand', '扎口Job');
  const subtitle = el('span', 'zj-setup-subtitle', '安装、部署与 AI 连接引导');
  brandText.append(brand, subtitle);
  brandWrap.append(avatar, brandText);

  const openBoardTop = el('a', 'zj-setup-btn zj-setup-btn-primary', '进入看板');
  openBoardTop.href = './';
  openBoardTop.dataset.action = 'open-board-top';

  topbarInner.append(brandWrap, openBoardTop);
  topbar.append(topbarInner);

  const main = el('main', 'zj-setup-main');

  // Hero: 已部署直达看板 + 一句话安装说明
  const hero = el('section', 'zj-setup-hero');
  hero.setAttribute('aria-label', '快速入口');
  const kicker = el('span', 'zj-setup-kicker', SETUP_ENVIRONMENTS[mode].badge);
  const h1 = el('h1', undefined, '安装、更新或连接 ZakoJob');
  const lead = el(
    'p',
    'zj-setup-lead',
    '已有看板可直接打开。接入助手时沿用当前实例，无需重新安装。仅发仓库链接时，助手会先确认你的意图，不会发布、开通邮箱、写入看板或启动自动任务。',
  );
  const heroActions = el('div', 'zj-setup-hero-actions');
  const openBoardHero = el('a', 'zj-setup-btn zj-setup-btn-primary', '打开看板');
  openBoardHero.href = './';
  openBoardHero.dataset.action = 'open-board-hero';
  const openDemoHero = el('a', 'zj-setup-btn zj-setup-btn-ghost', '先看日程示例');
  openDemoHero.href = './schedule-demo.html?scene=dense-month';
  const projectLink = el('a', 'zj-setup-btn zj-setup-btn-ghost', '项目仓库');
  projectLink.href = REPO_URL;
  projectLink.rel = 'noopener noreferrer';
  projectLink.target = '_blank';
  heroActions.append(openBoardHero, openDemoHero, projectLink);
  hero.append(kicker, h1, lead, heroActions);

  // Section 1: 复制指令
  const promptSec = el('section', 'zj-setup-section');
  promptSec.setAttribute('aria-label', '复制指令');
  const promptHead = el('div', 'zj-setup-section-head');
  promptHead.append(
    el('h2', undefined, '1. 复制通用指令'),
    el(
      'p',
      undefined,
      '选一条指令发给助手。使用分支时附上完整链接，例如 /tree/v03/agent-sync-preview，按该分支或提交读取 AGENTS.md 和 docs/agent-setup.md，不能退回 main。',
    ),
  );
  const promptGrid = el('div', 'zj-setup-grid');
  promptGrid.append(
    createCopyCard(SETUP_PROMPTS.install),
    createCopyCard(SETUP_PROMPTS.update),
  );
  const connectCard = createConnectionCard(mode);

  const browseOnlyNotice = el('div', 'zj-setup-notice');
  browseOnlyNotice.append(
    el('strong', undefined, '如果你的 AI 当前只能浏览网页（无终端、无部署工具）'),
    el(
      'p',
      undefined,
      'Agent 会先自查执行与站点发布能力；在仅浏览环境下，它会如实说明缺少本地终端或站点部署工具，不会假装启动。请改用具备终端或站点发布能力的 Agent，或直接在电脑终端运行下方本机命令。',
    ),
  );
  promptSec.append(promptHead, connectCard, promptGrid, browseOnlyNotice);

  // Section 2: 安装步骤与最多两问分流
  const stepsSec = el('section', 'zj-setup-section');
  stepsSec.setAttribute('aria-label', '安装步骤与能力分流');
  const stepsHead = el('div', 'zj-setup-section-head');
  stepsHead.append(
    el('h2', undefined, '2. 最多两问分流与三条路径'),
    el(
      'p',
      undefined,
      '需求明确时直接按授权继续。仅发链接且意图不明时，助手会先确认你想了解项目、安装更新还是接入已有看板。需要安装时，再把可用选项合并成一问，最多问 2 个通俗问题。',
    ),
  );

  const localCard = createCopyCard(SETUP_PROMPTS['local-commands']);

  const pathsGrid = el('div', 'zj-setup-grid-3');

  const pathLocal = el('article', 'zj-setup-card');
  pathLocal.append(
    (() => {
      const h = el('div', 'zj-setup-card-head');
      h.append(el('h3', undefined, '路径 A · 本机零部署'), el('span', 'zj-setup-badge is-accent', '默认主线'));
      return h;
    })(),
    (() => {
      const ul = el('ul', 'zj-setup-list');
      const l1 = el('li');
      l1.append('准备环境：', el('span', undefined, 'Node.js 22.12 或更高版本。'));
      const l2 = el('li');
      l2.append('启动与预览固定：', el('code', 'zj-setup-inline-code', 'http://localhost:5173'), el('span', undefined, '（dev 与 preview 共用，端口被占用时直接报错，不自动换端口）。'));
      const l3 = el('li');
      l3.append('升级方式：', el('span', undefined, '重要数据建议先导出 JSON 备份；拉取最新代码执行 '), el('code', 'zj-setup-inline-code', 'npm ci'), el('span', undefined, ' 并在原址重启，同一浏览器配置、同源且未清理站点数据时可继续读回。'));
      ul.append(l1, l2, l3);
      return ul;
    })(),
  );

  const pathStatic = el('article', 'zj-setup-card');
  pathStatic.append(
    (() => {
      const h = el('div', 'zj-setup-card-head');
      h.append(el('h3', undefined, '路径 B · 任意平台静态 Sites'), el('span', 'zj-setup-badge', 'IndexedDB'));
      return h;
    })(),
    (() => {
      const ul = el('ul', 'zj-setup-list');
      const l1 = el('li');
      l1.append('构建产物：', el('span', undefined, '只运行 '), el('code', 'zj-setup-inline-code', 'npm run build'), el('span', undefined, ' 发布 '), el('code', 'zj-setup-inline-code', 'dist/'), el('span', undefined, '（不跑 build:sites）。'));
      const l2 = el('li');
      l2.append('已部署入口：', el('span', undefined, '访问站点根路径 '), el('code', 'zj-setup-inline-code', '/'), el('span', undefined, ' 直达看板，引导保留在 '), el('code', 'zj-setup-inline-code', '/setup.html'), el('span', undefined, '；AI 同步仅支持人工 #prefill= 预填（上限 L2）。'));
      const l3 = el('li');
      l3.append('同源更新：', el('span', undefined, '覆盖原有同一协议、主机与端口的站点产物；仅同一浏览器配置且未清理站点数据时可读回原本地记录，重要数据建议先导出备份。'));
      ul.append(l1, l2, l3);
      return ul;
    })(),
  );

  const pathD1 = el('article', 'zj-setup-card');
  pathD1.append(
    (() => {
      const h = el('div', 'zj-setup-card-head');
      h.append(el('h3', undefined, '路径 C · 私有 D1 站点'), el('span', 'zj-setup-badge is-green', '多端同步'));
      return h;
    })(),
    (() => {
      const ul = el('ul', 'zj-setup-list');
      const l1 = el('li');
      l1.append('适用平台：', el('span', undefined, '支持 D1 绑定与站主身份注入的平台，使用并复用同一独立部署副本与原实例。'));
      const l2 = el('li');
      l2.append('同步与构建：', el('span', undefined, '先运行 '), el('code', 'zj-setup-inline-code', 'npm run sites:sync -- --dry-run --json'), el('span', undefined, ' 判定 '), el('code', 'zj-setup-inline-code', 'backupRequired'), el('span', undefined, '（重要数据建议先备份），再同步并 '), el('code', 'zj-setup-inline-code', 'npm run build:sites'), el('span', undefined, '。'));
      const l3 = el('li');
      l3.append('安全边界：', el('span', undefined, '只读 '), el('code', 'zj-setup-inline-code', 'OWNER_USER_ID'), el('span', undefined, ' 与可选 '), el('code', 'zj-setup-inline-code', 'AGENT_API_TOKEN'), el('span', undefined, '，绝不把 project_id 或凭据写入仓库或指令。'));
      ul.append(l1, l2, l3);
      return ul;
    })(),
  );

  pathsGrid.append(pathLocal, pathStatic, pathD1);
  stepsSec.append(stepsHead, localCard, pathsGrid);

  // Section 3: AI 同步四项能力组合与 L1–L5 分级
  const capabilitySec = el('section', 'zj-setup-section');
  capabilitySec.setAttribute('aria-label', 'AI 同步能力分级');
  capabilitySec.dataset.section = 'agent-capability';
  const capabilityHead = el('div', 'zj-setup-section-head');
  capabilityHead.append(
    el('h2', undefined, '3. AI 助手能力组合与 L1–L5 分级'),
    el(
      'p',
      undefined,
      '每位主助手只连所在平台的一个实例。未知平台也按下列四项自查，选一条可用路径。请助手分别报告最高已验证等级、当前策略和运行限制。构建类型无法证明已接入或已授权。',
    ),
  );

  const dimsGrid = el('div', 'zj-setup-grid-4');
  for (const dim of FOUR_CAPABILITY_DIMENSIONS) {
    const dimCard = el('article', 'zj-setup-card zj-setup-dim-card');
    dimCard.dataset.capabilityDim = dim.id;
    dimCard.append(
      el('h3', undefined, dim.title),
      el('p', 'zj-setup-dim-options', dim.options.join(' / ')),
      el('p', undefined, dim.note),
    );
    dimsGrid.append(dimCard);
  }

  const levelTableWrap = el('div', 'zj-setup-table-wrap');
  const levelTable = el('table', 'zj-setup-table');
  const levelThead = document.createElement('thead');
  const levelHeadRow = document.createElement('tr');
  for (const label of ['等级', '能力含义', '实测与限制口径']) {
    levelHeadRow.append(el('th', undefined, label));
  }
  levelThead.append(levelHeadRow);
  const levelTbody = document.createElement('tbody');
  for (const spec of CAPABILITY_LEVEL_SPECS) {
    const tr = document.createElement('tr');
    tr.dataset.levelRow = spec.level;
    tr.append(
      el('td', 'zj-setup-level-cell', spec.level),
      el('td', undefined, `${spec.title}：${spec.summary}`),
      el('td', undefined, spec.evidenceRequired),
    );
    levelTbody.append(tr);
  }
  levelTable.append(levelThead, levelTbody);
  levelTableWrap.append(levelTable);

  const examplesCard = el('div', 'zj-setup-card');
  examplesCard.dataset.capabilityExamples = 'true';
  const examplesHead = el('div', 'zj-setup-card-head');
  examplesHead.append(
    el('h3', undefined, '六类典型报告示例'),
    el('span', 'zj-setup-badge', '示例口径 · 非当前实例状态'),
  );
  const examplesList = el('ul', 'zj-setup-list');
  for (const item of CAPABILITY_EXAMPLE_CASES) {
    const report = evaluateAgentCapabilityReport(item.input);
    const li = el('li');
    li.dataset.exampleId = item.id;
    li.append(
      el('strong', undefined, `${item.title}：`),
      el(
        'span',
        undefined,
        `最高等级「${report.highestLevelText}」；当前策略「${report.activePolicyLabel}」；${report.restrictions.join(' ')}`,
      ),
    );
    examplesList.append(li);
  }
  examplesCard.append(examplesHead, examplesList);

  capabilitySec.append(capabilityHead, dimsGrid, levelTableWrap, examplesCard);

  // Section 4: 存储说明与隔离规则
  const storageSec = el('section', 'zj-setup-section');
  storageSec.setAttribute('aria-label', '存储与隔离说明');
  const storageHead = el('div', 'zj-setup-section-head');
  storageHead.append(
    el('h2', undefined, '4. 数据存在哪里？同源续用与环境隔离'),
    el(
      'p',
      undefined,
      '升级前请先导出岗位 JSON。邀请资料、会议入口、邮件原文、授权和去重记录不随岗位迁移，请保留原数据。静态版原地升级 IndexedDB 到 v2，遇到阻塞请关闭旧标签再重试，切勿删库或强制降级。',
    ),
  );

  const tableWrap = el('div', 'zj-setup-table-wrap');
  const table = el('table', 'zj-setup-table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['运行方式', '数据保存位置', '隔离与更新规则']) {
    headRow.append(el('th', undefined, label));
  }
  thead.append(headRow);

  const tbody = document.createElement('tbody');
  const rows: Array<[string, string, string]> = [
    [
      '本机运行（dev / preview）',
      '当前浏览器的 IndexedDB',
      '固定绑定 http://localhost:5173。同一浏览器配置、同源（协议、主机、端口一致）且未清理站点数据时，刷新或同址升级可继续读回；换端口、换浏览器配置、清数据或开无痕窗口会看到各自独立的空白看板，重要数据建议先备份。',
    ],
    [
      '静态 Sites 托管',
      '各设备当前浏览器的 IndexedDB',
      '按「协议 + 主机 + 端口」与浏览器配置隔离。仅同一浏览器配置、同源覆盖发布 dist/ 且未清理站点数据时可读回原本地记录；跨设备、换源或重要升级前，请在「设置 → 备份与恢复」先导出 JSON 备份。',
    ],
    [
      '私有 D1 站点',
      '该站点绑定的 D1 数据库',
      '升级时复用原站点实例（保留原 D1 绑定与站主 OWNER_USER_ID 配置）；多设备登录同一网址自动同步，结构变更或重要升级前先导出 JSON 备份。',
    ],
  ];
  for (const [mode, location, rule] of rows) {
    const tr = document.createElement('tr');
    tr.append(el('td', undefined, mode), el('td', undefined, location), el('td', undefined, rule));
    tbody.append(tr);
  }
  table.append(thead, tbody);
  tableWrap.append(table);
  storageSec.append(storageHead, tableWrap);

  // Section 5: 验收检查清单
  const verifySec = el('section', 'zj-setup-section');
  verifySec.setAttribute('aria-label', '安装与更新验收');
  const verifyHead = el('div', 'zj-setup-section-head');
  verifyHead.append(
    el('h2', undefined, '5. 验收核对清单'),
    el(
      'p',
      undefined,
      '安装、升级或接入 AI 助手完成后，建议用虚构测试岗位快速走一遍下面 5 项确认；请勿在公开测试脚本或演示里写入真实个人投递信息。',
    ),
  );
  const verifyCard = el('div', 'zj-setup-card');
  const verifyList = el('ol', 'zj-setup-list');
  const checks = [
    '访问站点根地址（例如 http://localhost:5173/）直接打开「岗位」工作台，空板显示「还没有记录岗位」与「添加岗位」按钮。',
    '添加一条虚构岗位（例如「青禾科技 · 后端开发实习生」）后刷新页面，确认该岗位仍留在看板中。',
    '同址更新后确认虚构岗位可读回。换浏览器验证静态数据隔离，私有版用同一站主账号验证跨端读回。',
    '打开右上角「设置 → 备份与恢复」，确认可以导出 JSON 备份（空板可导入，非空板会拒绝覆盖已有岗位）。',
    '打开「设置 → 关于与安装引导」回到本页。核对构建类型与连接指令，未实测的能力标为待验证。',
  ];
  for (const text of checks) {
    verifyList.append(el('li', undefined, text));
  }
  verifyCard.append(verifyList);
  verifySec.append(verifyHead, verifyCard);

  // Footer
  const footer = el('footer', 'zj-setup-footer');
  const fontNotice = el(
    'span',
    undefined,
    '扎口Job · 界面使用 MiSans（MiSans VF 5.0.0）字体，版权归小米所有。',
  );
  const backLink = el('a', undefined, '返回求职看板 →');
  backLink.href = './';
  footer.append(fontNotice, backLink);

  main.append(hero, promptSec, stepsSec, capabilitySec, storageSec, verifySec, footer);
  shell.append(topbar, main);
  container.replaceChildren(shell);
}
