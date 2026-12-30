/** 正式工作台 UI、双手机历史交互与 JobBoardStore 联调契约测试。 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  defaultBoardPreferences,
  type BoardPreferences,
  type CommandOutcome,
  type JobBoardStore,
  type JobCommand,
} from '../../src/data/contract.ts';
import {
  clearOutcome,
  createJob,
  logAppliedStep,
  logAssessmentStep,
  logInterviewStep,
  logOcStep,
  logOfferStep,
  recordOutcome,
  removeLatestStep,
  setJobStar,
  updateAssessmentStep,
  updateInterviewStep,
  updateJobProfile,
  updateOfferStep,
  type Job,
} from '../../src/domain/index.ts';
import { createAgendaSection } from '../../src/ui/components/agenda-section.ts';
import { createDesktopJobBoard } from '../../src/ui/components/desktop-job-card.ts';
import {
  createJobTimeline,
  type TimelineScrollState,
} from '../../src/ui/components/job-timeline.ts';
import { createJobFormDialog } from '../../src/ui/components/job-form-dialog.ts';
import { createMobileJobBoard } from '../../src/ui/components/mobile-job-card.ts';
import {
  createCalendarView,
  createScheduleTimelineView,
  createScheduleViewState,
} from '../../src/ui/components/schedule-views.ts';
import {
  createBackupPanel,
  createLayoutPreferencesPanel,
  createSettingsDialog,
} from '../../src/ui/components/settings-about.ts';
import { createStepFormDialog } from '../../src/ui/components/step-form-dialog.ts';
import { createDesignBaselineJobs } from '../../src/ui/demo/sample-jobs.ts';
import {
  buildCompanyBoardEntries,
  buildDeadlineFromInputs,
  countJobsByCategory,
  deriveUpcomingAgenda,
  filterJobsByCategory,
  formatJdForDisplay,
  formatTimeValue,
  formatUrlDisplay,
  getCompleteActionLabel,
  getContextualJobActions,
  getJobCategory,
  getLatestStep,
  inferNextInterviewRound,
  normalizeCompanyGroupKey,
  resolveEffectiveLayout,
  sanitizeHttpUrl,
  sortJobsByStar,
} from '../../src/ui/format.ts';
import type { JobCardData } from '../../src/ui/types.ts';
import { createJobBoardApp } from '../../src/ui/workspace/app.ts';
import { encodePrefill } from '../../src/ui/prefill.ts';
import {
  createScheduleNavBar,
  locateJobAndStep,
} from '../../src/ui/workspace/schedule-navigation.ts';

class MockClassList {
  private set = new Set<string>();
  constructor(private owner: MockElement) {}
  add(...names: string[]) {
    for (const n of names) if (n) this.set.add(n);
    this.sync();
  }
  remove(...names: string[]) {
    for (const n of names) this.set.delete(n);
    this.sync();
  }
  toggle(name: string, force?: boolean) {
    if (force === undefined) {
      if (this.set.has(name)) this.set.delete(name);
      else this.set.add(name);
    } else if (force) this.set.add(name);
    else this.set.delete(name);
    this.sync();
  }
  contains(name: string) {
    return this.set.has(name);
  }
  setFromString(str: string) {
    this.set = new Set(str.split(/\s+/).filter(Boolean));
  }
  private sync() {
    this.owner.attrs.set('class', [...this.set].join(' '));
  }
}

class MockNode {
  parentNode: MockElement | null = null;
  nodeType = 1;
}

class MockTextNode extends MockNode {
  override nodeType = 3;
  constructor(public textContent: string) {
    super();
  }
}

class MockElement extends MockNode {
  tagName: string;
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  classList: MockClassList;
  children: MockElement[] = [];
  childNodes: MockNode[] = [];
  style: Record<string, unknown> & { setProperty(name: string, val: string): void } = {
    setProperty(name: string, val: string) {
      this[name] = val;
    },
  };
  listeners = new Map<string, Array<(e: unknown) => void>>();
  hidden = false;
  disabled = false;
  inert = false;
  tabIndex = 0;
  open = false;
  checked = false;
  value = '';
  name = '';
  type = '';
  rows = 2;
  placeholder = '';
  autocomplete = '';
  noValidate = false;
  accept = '';
  clientWidth = 360;
  scrollWidth = 360;
  scrollLeft = 0;
  offsetWidth = 250;
  offsetHeight = 240;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    this.classList = new MockClassList(this);
  }
  get className() {
    return this.attrs.get('class') ?? '';
  }
  set className(val: string) {
    this.classList.setFromString(val);
    this.attrs.set('class', val);
  }
  private _text = '';
  get textContent(): string {
    if (this.childNodes.length === 0) return this._text;
    return this.childNodes
      .map((n) =>
        n instanceof MockTextNode ? n.textContent : (n as MockElement).textContent,
      )
      .join('');
  }
  set textContent(val: string) {
    this._text = val;
    this.children = [];
    this.childNodes = val ? [new MockTextNode(val)] : [];
  }
  set innerHTML(val: string) {
    if (val === '') {
      this._text = '';
      this.children = [];
      this.childNodes = [];
    }
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
    if (name === 'class') this.classList.setFromString(value);
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name === 'class') this.classList.setFromString('');
  }
  append(...nodes: Array<MockNode | string>) {
    for (const node of nodes) {
      const n = typeof node === 'string' ? new MockTextNode(node) : node;
      n.parentNode = this;
      this.childNodes.push(n);
      if (n instanceof MockElement) this.children.push(n);
    }
  }
  appendChild(node: MockNode) {
    this.append(node);
    return node;
  }
  replaceChildren(...nodes: Array<MockNode | string>) {
    this.children = [];
    this.childNodes = [];
    this.append(...nodes);
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode.childNodes = this.parentNode.childNodes.filter(
        (c) => c !== this,
      );
      this.parentNode = null;
    }
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  removeEventListener(type: string, fn: (e: unknown) => void) {
    const arr = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      arr.filter((f) => f !== fn),
    );
  }
  dispatch(type: string, extra: Record<string, unknown> = {}) {
    const ev = {
      target: this,
      currentTarget: this,
      stopPropagation() {},
      preventDefault() {},
      ...extra,
    };
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
  click() {
    this.dispatch('click');
  }
  focus() {
    const doc = (globalThis as { document?: { activeElement?: unknown } }).document;
    if (doc) doc.activeElement = this;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  reset() {
    for (const el of this.querySelectorAll<MockElement>('input, textarea, select')) {
      if (el.tagName === 'SELECT') el.value = el.children[0]?.value ?? '';
      else el.value = '';
    }
  }
  scrollIntoView() {}
  scrollTo(opts: { left: number }) {
    this.scrollLeft = opts.left;
    this.dispatch('scroll');
  }
  getBoundingClientRect() {
    return { top: 100, bottom: 136, left: 600, right: 700, width: 100, height: 36 };
  }
  get isConnected() {
    return true;
  }
  private matchesSimple(sel: string): boolean {
    const attrMatches = [...sel.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
    const stripped = sel.replace(/\[[^\]]+\]/g, '');
    const dotIdx = stripped.indexOf('.');
    const tagPart = dotIdx === -1 ? stripped : stripped.slice(0, dotIdx);
    const classParts =
      dotIdx === -1 ? [] : stripped.slice(dotIdx + 1).split('.').filter(Boolean);
    if (tagPart && this.tagName !== tagPart.toUpperCase()) return false;
    for (const cls of classParts) if (!this.classList.contains(cls)) return false;
    for (const [, key, val] of attrMatches) {
      if (key!.startsWith('data-')) {
        const camel = key!
          .slice(5)
          .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
        const actual = this.dataset[camel];
        if (val === undefined ? actual === undefined : actual !== val) return false;
      } else {
        const actual =
          this.attrs.get(key!) ??
          (key === 'name' ? this.name : key === 'type' ? this.type : undefined);
        if (val === undefined ? actual === undefined : actual !== val) return false;
      }
    }
    return true;
  }
  private matchesSelector(sel: string): boolean {
    if (sel.includes(',')) {
      return sel.split(',').some((s) => this.matchesSelector(s.trim()));
    }
    const parts = sel.trim().split(/\s+/);
    if (parts.length === 1) return this.matchesSimple(parts[0]!);
    const last = parts[parts.length - 1]!;
    if (!this.matchesSimple(last)) return false;
    let cur = this.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !cur.matchesSimple(parts[i]!)) cur = cur.parentNode;
      if (!cur) return false;
      cur = cur.parentNode;
    }
    return true;
  }
  querySelectorAll<T = MockElement>(sel: string): T[] {
    const out: T[] = [];
    const walk = (el: MockElement) => {
      for (const child of el.children) {
        if (child.matchesSelector(sel)) out.push(child as unknown as T);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector<T = MockElement>(sel: string): T | null {
    return this.querySelectorAll<T>(sel)[0] ?? null;
  }
  closest<T = MockElement>(sel: string): T | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (cur.matchesSelector(sel)) return cur as unknown as T;
      cur = cur.parentNode;
    }
    return null;
  }
  contains(node: MockNode | null): boolean {
    let cur: MockNode | null = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

function installDomGlobals(): void {
  const doc = new MockElement('document') as unknown as Record<string, unknown>;
  doc.createElement = (tag: string) => new MockElement(tag);
  doc.createElementNS = (_ns: string, tag: string) => new MockElement(tag);
  doc.createTextNode = (text: string) => new MockTextNode(text);
  doc.body = new MockElement('body');
  doc.activeElement = doc.body;

  Object.assign(globalThis, {
    document: doc,
    HTMLButtonElement: MockElement,
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: (query: string) => ({
        matches: query.includes('1200'),
        addEventListener() {},
        removeEventListener() {},
      }),
    },
    CSS: { escape: (s: string) => s },
  });
}

function installPrefillLocation(encoded: string): string[] {
  const replacements: string[] = [];
  const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
  const hash = `#prefill=${encoded}`;
  win.location = {
    href: `https://board.example/app?theme=warm${hash}`,
    hash,
  };
  win.history = {
    replaceState(_data: unknown, _unused: string, url?: string | URL | null) {
      replacements.push(String(url));
    },
  };
  return replacements;
}

function createMemoryDomainStore(): {
  store: JobBoardStore;
  commands: JobCommand[];
  prefPatches: unknown[];
  setForceUnconfirmedOnce: () => void;
  injectExternalStep: (jobId: string, round: string) => void;
} {
  let jobs: Job[] = [];
  let prefs: BoardPreferences = defaultBoardPreferences();
  const commands: JobCommand[] = [];
  const prefPatches: unknown[] = [];
  let forceUnconfirmed = false;

  const store: JobBoardStore = {
    mode: 'sites',
    async listJobs() {
      return { ok: true, value: jobs };
    },
    async getJob(jobId) {
      return { ok: true, value: jobs.find((j) => j.id === jobId) ?? null };
    },
    async submitJobCommand(cmd): Promise<CommandOutcome> {
      commands.push(cmd);
      if (forceUnconfirmed) {
        forceUnconfirmed = false;
        return { status: 'unconfirmed' };
      }
      if (cmd.kind === 'create-job') {
        const res = createJob(cmd.input, { generateId: () => cmd.jobId });
        if (!res.ok) return { status: 'rejected', failure: res.failure };
        jobs = [...jobs, res.job];
        return { status: 'confirmed', job: res.job };
      }
      const existing = jobs.find((j) => j.id === cmd.jobId);
      if (!existing) {
        return {
          status: 'rejected',
          failure: { reason: 'invalidInput', message: '岗位不存在' },
        };
      }
      let res;
      switch (cmd.kind) {
        case 'update-profile':
          res = updateJobProfile(existing, cmd.expectedVersion, cmd.patch);
          break;
        case 'set-star':
          res = setJobStar(existing, cmd.expectedVersion, cmd.starred);
          break;
        case 'log-step': {
          const opt = { generateId: () => cmd.nodeId };
          if (cmd.step.kind === 'applied')
            res = logAppliedStep(existing, cmd.expectedVersion, opt);
          else if (cmd.step.kind === 'assessment')
            res = logAssessmentStep(
              existing,
              cmd.expectedVersion,
              { deadline: cmd.step.deadline },
              opt,
            );
          else if (cmd.step.kind === 'interview')
            res = logInterviewStep(
              existing,
              cmd.expectedVersion,
              { round: cmd.step.round, scheduledAt: cmd.step.scheduledAt },
              opt,
            );
          else if (cmd.step.kind === 'oc')
            res = logOcStep(existing, cmd.expectedVersion, opt);
          else
            res = logOfferStep(
              existing,
              cmd.expectedVersion,
              { replyDeadline: cmd.step.replyDeadline },
              opt,
            );
          break;
        }
        case 'update-step':
          if (cmd.payload.targetKind === 'assessment')
            res = updateAssessmentStep(
              existing,
              cmd.expectedVersion,
              cmd.nodeId,
              cmd.payload.patch,
            );
          else if (cmd.payload.targetKind === 'interview')
            res = updateInterviewStep(
              existing,
              cmd.expectedVersion,
              cmd.nodeId,
              cmd.payload.patch,
            );
          else
            res = updateOfferStep(
              existing,
              cmd.expectedVersion,
              cmd.nodeId,
              cmd.payload.patch,
            );
          break;
        case 'remove-latest-step':
          res = removeLatestStep(
            existing,
            cmd.expectedVersion,
            cmd.expectedLastNodeId,
          );
          break;
        case 'record-outcome':
          res = recordOutcome(existing, cmd.expectedVersion, cmd.status);
          break;
        case 'clear-outcome':
          res = clearOutcome(existing, cmd.expectedVersion);
          break;
      }
      if (!res.ok) return { status: 'rejected', failure: res.failure };
      jobs = jobs.map((j) => (j.id === res.job.id ? res.job : j));
      return { status: 'confirmed', job: res.job };
    },
    async getPreferences() {
      return { ok: true, value: prefs };
    },
    async savePreferences(patch) {
      prefPatches.push(patch);
      prefs = {
        shared: patch.shared ?? prefs.shared,
        mobile: patch.mobile ?? prefs.mobile,
        desktop: patch.desktop ?? prefs.desktop,
      };
      return { status: 'confirmed', preferences: prefs };
    },
    async exportSnapshot() {
      return {
        ok: true,
        backup: {
          format: BACKUP_FORMAT,
          version: BACKUP_VERSION,
          applications: jobs,
          preferences: prefs,
        },
      };
    },
    async importBackup() {
      if (jobs.length > 0) {
        return {
          status: 'rejected',
          reason: 'targetNotEmpty',
          message: '目标已有岗位，拒绝导入',
        };
      }
      return { status: 'confirmed' };
    },
  };

  return {
    store,
    commands,
    prefPatches,
    setForceUnconfirmedOnce: () => {
      forceUnconfirmed = true;
    },
    injectExternalStep: (jobId, round) => {
      const target = jobs.find((j) => j.id === jobId)!;
      const res = logInterviewStep(target, target.version, { round });
      assert.equal(res.ok, true);
      if (res.ok) jobs = jobs.map((j) => (j.id === jobId ? res.job : j));
    },
  };
}

describe('前端格式、安全校验与期限精度', () => {
  it('未指定新轮次时，工作台与快捷动作都按当前节点推算，改名与撤回后立即重算', () => {
    const suggest = (...rounds: string[]) => {
      const steps = rounds.map((roundLabel, index) => ({
        id: String(index), kind: 'interview' as const, status: 'completed' as const, roundLabel,
      }));
      const action = getContextualJobActions({
        id: 'rounds', version: 1, company: '云杉', position: '开发', starred: false,
        result: null, steps: steps.length ? steps : [{ id: 'apply', kind: 'applied' }],
      }).find(item => item.actionId === 'interview');
      assert.ok(action?.kind === 'append-step' && action.input.kind === 'interview');
      assert.equal(action.input.roundLabel, inferNextInterviewRound(steps));
      return action.input.roundLabel;
    };
    assert.equal(suggest(), '一面');
    assert.equal(suggest('二面'), '三面');
    assert.equal(suggest('技术面', '技术面'), '三面');
    const rounds = ['一面', '四面'];
    assert.equal(suggest(...rounds), '五面');
    rounds.pop();
    assert.equal(suggest(...rounds), '二面');
    rounds[0] = '三面';
    assert.equal(suggest(...rounds), '四面');
    assert.equal(suggest('终面'), '加面');
    assert.equal(suggest('加面'), '加面');
  });

  it('仅允许 http/https 外链并保留日期或时刻精度', () => {
    assert.equal(
      sanitizeHttpUrl('https://jobs.example.com/p/42'),
      'https://jobs.example.com/p/42',
    );
    assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeHttpUrl('data:text/html,hi'), null);
    assert.equal(formatUrlDisplay('https://jobs.example.com/p/42'), 'jobs.example.com/p/42');

    const dateOnly = buildDeadlineFromInputs('2026-12-05', '', undefined);
    assert.equal(dateOnly.ok, true);
    if (dateOnly.ok) {
      assert.deepEqual(dateOnly.value, { precision: 'date', date: '2026-12-05' });
      assert.equal(formatTimeValue(dateOnly.value), '12月5日 周六');
    }

    const dt = buildDeadlineFromInputs('2026-11-27', '15:00', 'Asia/Shanghai');
    assert.equal(dt.ok, true);
    if (dt.ok) {
      assert.deepEqual(dt.value, {
        precision: 'datetime', date: '2026-11-27', time: '15:00', timeZone: 'Asia/Shanghai',
      });
    }

    assert.equal(buildDeadlineFromInputs('', '15:00', 'Asia/Shanghai').ok, false);
  });

  it('近期安排随结果排除与恢复，布局覆盖互不干扰', () => {
    const sample: JobCardData[] = [
      {
        id: 'j1',
        version: 1,
        company: '青禾科技',
        position: '后端',
        starred: true,
        result: null,
        steps: [
          {
            id: 's1',
            kind: 'interview',
            roundLabel: '二面',
            status: 'pending',
            scheduledAt: { precision: 'datetime', date: '2026-11-27', time: '15:00' },
          },
        ],
      },
      {
        id: 'j2',
        version: 1,
        company: '拾光数据',
        position: '数仓',
        starred: false,
        result: 'declined',
        steps: [
          {
            id: 's2',
            kind: 'written_offer',
            deadline: { precision: 'date', date: '2026-12-05' },
          },
        ],
      },
    ];
    assert.equal(deriveUpcomingAgenda(sample).length, 1);
    assert.equal(
      deriveUpcomingAgenda([sample[0]!, { ...sample[1]!, result: null }]).length,
      2,
    );

    const prefs: BoardPreferences = {
      shared: {
        modules: [
          { id: 'jobs', visible: true },
          { id: 'schedule', visible: true },
        ],
      },
      mobile: {
        overridden: true,
        layout: {
          modules: [
            { id: 'schedule', visible: true },
            { id: 'jobs', visible: true },
          ],
        },
      },
      desktop: { overridden: false },
    };
    assert.equal(resolveEffectiveLayout(prefs, 'mobile').isOverride, true);
    assert.equal(resolveEffectiveLayout(prefs, 'mobile').layout.modules[0]!.id, 'schedule');
    assert.equal(resolveEffectiveLayout(prefs, 'desktop').isOverride, false);
    assert.equal(resolveEffectiveLayout(prefs, 'desktop').layout.modules[0]!.id, 'jobs');
  });
});

describe('桌面卡与手机双候选交互（1.1、1.2、3.1）', () => {
  it('空板展示添加岗位，手机回看一面时更新动作仍指向二面', () => {
    installDomGlobals();
    const baseline = createDesignBaselineJobs();
    const sorted = sortJobsByStar([...baseline].reverse());
    assert.equal(sorted[0]!.id, 'qinghe');
    assert.equal(sorted[sorted.length - 1]!.id, 'qiyuan');
    assert.equal(getCompleteActionLabel(getLatestStep(baseline[0]!)), '二面已面');

    const completedCalls: Array<{ jobId: string; stepId: string }> = [];
    const desktopEmpty = createDesktopJobBoard({
      jobs: [],
      callbacks: { onRequestAddJob() {} },
    });
    assert.ok((desktopEmpty.element as unknown as MockElement).querySelector('.zj-empty-board'));

    const swipeBoard = createMobileJobBoard({
      mode: 'swipe',
      jobs: baseline,
      callbacks: {
        onCompleteCurrentStep(job, step) {
          completedCalls.push({ jobId: job.id, stepId: step.id });
        },
      },
    });
    assert.equal(swipeBoard.getViewingStepIndex('qinghe'), 2);
    swipeBoard.setViewingStepIndex('qinghe', 1);
    assert.equal(swipeBoard.getViewingStepIndex('qinghe'), 1);

    const swipeEl = swipeBoard.element as unknown as MockElement;
    const card = swipeEl.querySelector('[data-job-id="qinghe"]')!;
    const completeBtn = card.querySelector('[data-action="complete-interview"]')!;
    assert.equal(completeBtn.dataset.targetStepId, 'qinghe-s3');
    completeBtn.click();
    assert.deepEqual(completedCalls, [{ jobId: 'qinghe', stepId: 'qinghe-s3' }]);

    const settings = createSettingsDialog();
    assert.ok((settings.dialog as unknown as MockElement).textContent.includes('MiSans'));
  });
});

describe('正式工作台接入真实 JobBoardStore（1.3–4.4）', () => {
  it('建档重送复用 jobId，表单绑定打开时版本，刷新保留冲突提示，固定布局不提交偏好', async () => {
    installDomGlobals();
    const mem = createMemoryDomainStore();
    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({
      container,
      store: mem.store,
      forceDevice: 'mobile',
    });
    await new Promise((r) => setTimeout(r, 20));
    const root = container as unknown as MockElement;

    assert.equal(app.getJobs().length, 0);
    assert.ok(root.querySelector('.zj-empty-board'));
    assert.equal(root.querySelector('.zj-app-topbar [data-action="add-job"]'), null);
    assert.equal(root.querySelector('.zj-app-topbar [data-action="top-add-job"]'), null);
    const headingAddBtn = root.querySelector('.zj-jobs-section .zj-section-heading [data-action="add-job"]');
    assert.ok(headingAddBtn);
    assert.ok(headingAddBtn.textContent.includes('添加岗位'));

    // 1) 从「岗位进展」标题行右侧打开建档弹窗并提交；unconfirmed 后重送复用同 jobId
    headingAddBtn.click();
    const jobForm = root.querySelector('dialog')!.querySelector('form')!;
    jobForm.querySelector<MockElement>('[name="url"]')!.value =
      'https://jobs.example.com/p/42';
    jobForm.querySelector<MockElement>('[name="location"]')!.value = '上海';
    jobForm.querySelector<MockElement>('[name="salary"]')!.value = '300 元/天';
    jobForm.querySelector<MockElement>('[name="jd"]')!.value = '熟悉 TypeScript';
    mem.setForceUnconfirmedOnce();
    jobForm.dispatch('submit');
    await new Promise((r) => setTimeout(r, 20));

    const banner = root.querySelector('.zj-feedback-banner')!;
    assert.equal(banner.dataset.tone, 'unknown');
    assert.ok(banner.textContent.includes('未确认是否保存，请刷新查看'));
    const firstCmd = mem.commands[0]!;
    assert.equal(firstCmd.kind, 'create-job');

    jobForm.dispatch('submit');
    await new Promise((r) => setTimeout(r, 20));
    const secondCmd = mem.commands[1]!;
    assert.equal(secondCmd.kind, 'create-job');
    assert.equal(secondCmd.jobId, firstCmd.jobId);
    assert.equal(mem.commands.length, 2, 'Create must submit a single atomic create-job without follow-up update-profile');
    assert.equal(app.getJobs().length, 1);
    assert.equal(app.getJobs()[0]!.location, '上海');
    assert.equal(app.getJobs()[0]!.salary, '300 元/天');
    assert.equal(app.getJobs()[0]!.jd, '熟悉 TypeScript');

    // 2) 打开编辑资料绑定 expectedVersion=1，外部写入升级到 2 后提交必须带 1 并触发冲突
    root.querySelector('[data-action="edit-details"]')!.click();
    mem.injectExternalStep(firstCmd.jobId, '二面');
    jobForm.querySelector<MockElement>('[name="company"]')!.value = '青禾科技';
    jobForm.querySelector<MockElement>('[name="position"]')!.value = '后端实习生';
    jobForm.dispatch('submit');
    await new Promise((r) => setTimeout(r, 20));

    const updateCmd = mem.commands.at(-1)!;
    assert.equal(updateCmd.kind, 'update-profile');
    if (updateCmd.kind === 'update-profile') {
      assert.equal(updateCmd.expectedVersion, 1);
    }
    assert.equal(banner.dataset.tone, 'conflict');

    // 3) 主动刷新重读版本 2 数据，同时保留未解决的冲突提示
    banner.querySelector('[data-action="refresh-from-banner"]')!.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(app.getJobs()[0]!.version, 2);
    assert.equal(app.getJobs()[0]!.steps.length, 1);
    assert.equal(banner.hidden, false);
    assert.equal(banner.dataset.tone, 'conflict');

    root.querySelector('[data-action="open-settings"]')!.click();
    assert.equal(root.querySelector('[data-scope="mobile"]'), null);
    assert.equal(mem.prefPatches.length, 0);
    assert.ok(root.querySelector('.zj-jobs-section .zj-section-heading [data-action="add-job"]'));
  });
});

describe('邮件预填进入正式工作台', () => {
  it('新建岗位预填只填表，不自动保存，确认后提交单条建档命令', async () => {
    installDomGlobals();
    const encoded = encodePrefill({
      mode: 'create-job',
      url: 'https://jobs.example.com/role/42',
      company: '青禾科技',
      position: '平台工程师',
      location: '上海',
      salary: '30k',
      jd: '负责平台服务开发',
    });
    const replacements = installPrefillLocation(encoded);
    const mem = createMemoryDomainStore();
    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: mem.store, forceDevice: 'desktop' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const root = container as unknown as MockElement;
    const dialog = root.querySelector('dialog')!;
    const form = dialog.querySelector('form')!;
    assert.equal(dialog.open, true);
    assert.deepEqual(replacements, ['/app?theme=warm']);
    assert.equal(form.querySelector<MockElement>('[name="url"]')!.value, 'https://jobs.example.com/role/42');
    assert.equal(form.querySelector<MockElement>('[name="company"]')!.value, '青禾科技');
    assert.equal(form.querySelector<MockElement>('[name="position"]')!.value, '平台工程师');
    assert.equal(form.querySelector<MockElement>('[name="location"]')!.value, '上海');
    assert.equal(form.querySelector<MockElement>('[name="salary"]')!.value, '30k');
    assert.equal(form.querySelector<MockElement>('[name="jd"]')!.value, '负责平台服务开发');
    assert.equal(mem.commands.length, 0, '打开预填表单不应写入');

    form.dispatch('submit');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(mem.commands.length, 1);
    assert.equal(mem.commands[0]?.kind, 'create-job');
    assert.equal(app.getJobs()[0]?.company, '青禾科技');
    app.destroy();
  });

  it('按规范化公司与职位唯一匹配岗位，预填日期型进展并保留日期精度', async () => {
    installDomGlobals();
    const mem = createMemoryDomainStore();
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'prefill-match-job',
      input: { company: '青禾科技', position: '后端工程师' },
    });
    const before = mem.commands.length;
    const encoded = encodePrefill({
      mode: 'log-step',
      company: ' 青禾科技 ',
      position: '后端工程师',
      step: { kind: 'interview', roundLabel: '二面', date: '2026-12-17' },
    });
    const replacements = installPrefillLocation(encoded);
    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: mem.store, forceDevice: 'mobile' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const root = container as unknown as MockElement;
    const stepDialog = root.querySelectorAll('dialog')[1]!;
    const form = stepDialog.querySelector('form')!;
    assert.equal(stepDialog.open, true);
    assert.deepEqual(replacements, ['/app?theme=warm']);
    assert.equal(form.querySelector<MockElement>('[name="kind"]')!.value, 'interview');
    assert.equal(form.querySelector<MockElement>('[name="roundPreset"]')!.value, '二面');
    assert.equal(form.querySelector<MockElement>('[name="date"]')!.value, '2026-12-17');
    assert.equal(form.querySelector<MockElement>('[name="clock"]')!.value, '');
    assert.equal(mem.commands.length, before, '打开进展预填表单不应自动提交');

    form.dispatch('submit');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const command = mem.commands.at(-1)!;
    assert.equal(command.kind, 'log-step');
    if (command.kind === 'log-step') {
      assert.equal(command.jobId, 'prefill-match-job');
      assert.equal(command.expectedVersion, 1);
      assert.deepEqual(command.step, {
        kind: 'interview',
        round: '二面',
        scheduledAt: { precision: 'date', date: '2026-12-17' },
      });
    }
    app.destroy();
  });

  it('空板先确认建档，再核对原有步骤，分两次提交', async () => {
    installDomGlobals();
    const encoded = encodePrefill({
      mode: 'log-step',
      company: '远山科技',
      position: '数据分析师',
      step: { kind: 'interview', roundLabel: '一面', date: '2026-12-18' },
    });
    const replacements = installPrefillLocation(encoded);
    const mem = createMemoryDomainStore();
    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: mem.store, forceDevice: 'desktop' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const root = container as unknown as MockElement;
    const jobDialog = root.querySelectorAll('dialog')[0]!;
    const form = jobDialog.querySelector('form')!;
    assert.equal(jobDialog.open, true);
    assert.equal(form.querySelector<MockElement>('[name="company"]')!.value, '远山科技');
    assert.equal(form.querySelector<MockElement>('[name="position"]')!.value, '数据分析师');
    assert.equal(mem.commands.length, 0);
    assert.deepEqual(replacements, ['/app?theme=warm']);
    form.dispatch('submit');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const stepDialog = root.querySelectorAll('dialog')[1]!;
    assert.equal(stepDialog.open, true);
    assert.equal(stepDialog.querySelector('[name="date"]')!.value, '2026-12-18');
    assert.equal(mem.commands.length, 1);
    stepDialog.querySelector('form')!.dispatch('submit');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(mem.commands[1]?.kind, 'log-step');
    assert.equal(mem.commands[1]?.jobId, mem.commands[0]?.jobId);
    app.destroy();
  });

  it('岗位读取失败保留链接，重试成功后仅接管一次', async () => {
    installDomGlobals();
    const encoded = encodePrefill({
      mode: 'create-job',
      company: '无法匹配',
      position: '岗位',
    });
    const replacements = installPrefillLocation(encoded);
    const mem = createMemoryDomainStore();
    let first = true;
    const failingStore: JobBoardStore = {
      ...mem.store,
      async listJobs() {
        if (!first) return mem.store.listJobs();
        first = false;
        return { ok: false, failure: { reason: 'unavailable', message: '看板读取失败' } };
      },
    };
    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: failingStore, forceDevice: 'desktop' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const root = container as unknown as MockElement;
    assert.deepEqual(replacements, []);
    assert.ok(root.querySelectorAll('dialog').every((dialog) => !dialog.open));
    assert.ok(root.querySelector('.zj-feedback-banner')?.textContent.includes('看板读取失败'));
    await app.refresh();
    assert.equal(root.querySelector('dialog')!.open, true);
    await app.refresh();
    assert.deepEqual(replacements, ['/app?theme=warm']);
    assert.equal(mem.commands.length, 0);
    app.destroy();
  });
});

describe('详情与结果版本', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  it('选择同名岗位后再确认步骤，详情改期、结束、恢复与资料编辑使用最新版本', async () => {
    installDomGlobals();
    const mem = createMemoryDomainStore();
    for (const jobId of ['a', 'b']) {
      await mem.store.submitJobCommand({
        kind: 'create-job', jobId,
        input: { company: '同名', position: '工程师', jobDescription: '详情正文' },
      });
    }
    installPrefillLocation(encodePrefill({
      mode: 'log-step', company: '同名', position: '工程师',
      step: { kind: 'interview', roundLabel: '二面', date: '2026-12-18' },
    }));
    const root = new MockElement('div');
    const app = createJobBoardApp({ container: root as unknown as HTMLElement, store: mem.store, forceDevice: 'desktop' });
    await app.refresh();
    const chooser = root.querySelector('.zj-prefill-chooser')!;
    assert.equal(chooser.open, true);
    chooser.querySelector('[data-target-job-id="a"]')!.click();
    const step = root.querySelectorAll('dialog')[1]!;
    assert.equal(step.querySelector('[name="date"]')!.value, '2026-12-18');
    assert.equal(mem.commands.length, 2);
    step.querySelector('form')!.dispatch('submit');
    await settle();
    assert.equal(mem.commands.at(-1)?.jobId, 'a');
    root.querySelector('[data-job-id="a"]')!.querySelector('[data-action="inspect-details"]')!.click();
    const detail = root.querySelector('.zj-dialog-detail')!;
    assert.ok(detail.textContent.includes('详情正文'));
    detail.querySelector('.zj-detail-history button')!.click();
    step.querySelector('[name="date"]')!.value = '2026-12-20';
    step.querySelector('form')!.dispatch('submit');
    await settle();
    for (const action of ['rejected', 'restore', 'profile']) {
      detail.querySelector(`[data-detail-action="${action}"]`)!.click();
      await settle();
    }
    root.querySelector('dialog form')!.dispatch('submit');
    await settle();
    assert.deepEqual(mem.commands.slice(2).map((cmd) => [cmd.kind, 'expectedVersion' in cmd && cmd.expectedVersion]),
      [['log-step', 1], ['update-step', 2], ['record-outcome', 3], ['clear-outcome', 4], ['update-profile', 5]]);
    assert.equal(detail.open, true);
    app.destroy();
  });

  it('原位已挂撤销绑定已确认版本，跨端修改后拒绝并读回', async () => {
    installDomGlobals();
    const mem = createMemoryDomainStore();
    await mem.store.submitJobCommand({ kind: 'create-job', jobId: 'a', input: { company: '甲', position: '乙' } });
    const root = new MockElement('div');
    const app = createJobBoardApp({ container: root as unknown as HTMLElement, store: mem.store, forceDevice: 'desktop' });
    await app.refresh();
    for (const conflict of [false, true]) {
      root.querySelector('[data-action="set-result-rejected"]')!.click();
      await settle();
      const version = app.getJobs()[0]!.version;
      if (conflict) await mem.store.submitJobCommand({ kind: 'set-star', jobId: 'a', expectedVersion: version, starred: true });
      const undo = root.querySelector('[data-action="undo-result"]')!;
      assert.equal(undo.hidden, false);
      undo.click();
      await settle();
      assert.deepEqual(mem.commands.at(-1), { kind: 'clear-outcome', jobId: 'a', expectedVersion: version });
      assert.equal(app.getJobs()[0]!.result, conflict ? 'rejected' : null);
      assert.equal(app.getJobs()[0]!.starred, conflict);
    }
    app.destroy();
  });
});

describe('JD 只读排版解折与结构保留', () => {
  const bytedanceSeedJd = [
    '团队介绍：产品研发和工程架构-Seed 团队深耕大',
    '模型技术在场景中的创新应用，负责多款AI产品的工',
    '程研发——包括豆包、飞书、豆包工作、豆包爱学、',
    'Gauth、猫箱等创新产品，覆盖消费级与企业级多个',
    '场景。我们致力于将大模型能力从“生成内容”推进',
    '到“完成工作”，让AI服务用户日常与企业协作。你',
    '将面对多模态交互、工具调用可靠性、企业级数据安',
    '全等真实工程挑战，与团队一起推动AI生产力落',
    '地。',
    '日常实习：面向全体在校生，为符合岗位要求的同学',
    '提供为期3个月及以上的项目实践机会。',
    '1、负责协助Seed产品研发技术运营团队做AI工具开',
    '发，进行提效建设；',
    '2、调研前沿AI理论，实施经验，推进AI能力在技术支',
    '持团队有效落地；',
    '3、参与AI和其他团队工具的开发和维护工作；',
    '4、协助团队其他成员，共同做好技术支持工作，处',
    '理技术问题；',
    '5、配合商业化团队，为内外部客户提供专业的技术',
    '解决方案；',
    '6、从数据层面总结提炼用户问题中的信息，与产品',
    '研发团队协同合作，持续优化产品能力。',
    '职位要求',
    '1、本科及以上学历在读，计算机及相关专业优先；',
  ].join('\n');

  it('解折窄栏复制的中文 JD 硬换行，同时保留带前缀段落、标题与编号列表边界', () => {
    const formatted = formatJdForDisplay(bytedanceSeedJd);
    assert.deepEqual(formatted.split('\n'), [
      '团队介绍：产品研发和工程架构-Seed 团队深耕大模型技术在场景中的创新应用，负责多款AI产品的工程研发——包括豆包、飞书、豆包工作、豆包爱学、Gauth、猫箱等创新产品，覆盖消费级与企业级多个场景。我们致力于将大模型能力从“生成内容”推进到“完成工作”，让AI服务用户日常与企业协作。你将面对多模态交互、工具调用可靠性、企业级数据安全等真实工程挑战，与团队一起推动AI生产力落地。',
      '日常实习：面向全体在校生，为符合岗位要求的同学提供为期3个月及以上的项目实践机会。',
      '1、负责协助Seed产品研发技术运营团队做AI工具开发，进行提效建设；',
      '2、调研前沿AI理论，实施经验，推进AI能力在技术支持团队有效落地；',
      '3、参与AI和其他团队工具的开发和维护工作；',
      '4、协助团队其他成员，共同做好技术支持工作，处理技术问题；',
      '5、配合商业化团队，为内外部客户提供专业的技术解决方案；',
      '6、从数据层面总结提炼用户问题中的信息，与产品研发团队协同合作，持续优化产品能力。',
      '职位要求',
      '1、本科及以上学历在读，计算机及相关专业优先；',
    ]);
  });

  it('保留英文硬换行词间空格、列表与显式空行分隔', () => {
    const englishJd = [
      'About the Role',
      'We are building low-latency distributed',
      'systems for real-time inference at global',
      'scale with strong reliability.',
      '',
      'Requirements',
      '- Experience with TypeScript, Node.js, and',
      'browser performance profiling.',
      '- Familiarity with SQLite and web storage',
      'APIs.',
    ].join('\n');

    assert.deepEqual(formatJdForDisplay(englishJd).split('\n'), [
      'About the Role',
      'We are building low-latency distributed systems for real-time inference at global scale with strong reliability.',
      '',
      'Requirements',
      '- Experience with TypeScript, Node.js, and browser performance profiling.',
      '- Familiarity with SQLite and web storage APIs.',
    ]);
  });

  it('不破坏普通短行手写或未硬换行的 JD 原有分行', () => {
    const plainShortJd = [
      '负责核心后台服务设计与开发。',
      '参与高并发链路性能优化。',
      '1. 熟悉 Go 或 Java 后端开发',
      '2. 熟悉 MySQL、Redis 常见调优',
      '3. 具备良好的团队协作与沟通能力',
    ].join('\n');

    assert.equal(formatJdForDisplay(plainShortJd), plainShortJd);

    const equalWidthBullets = [
      '• 负责广告检索与排序引擎核心模块开发；',
      '• 参与离线训练特征与在线推理链路优化；',
      '• 持续提升大规模分布式系统稳定性与吞吐。',
    ].join('\n');
    assert.equal(formatJdForDisplay(equalWidthBullets), equalWidthBullets);

    const unequalMediumLines = [
      '负责核心推荐算法工程落地与服务高可用治理',
      '熟悉分布式缓存、消息队列与微服务监控体系建设以及线下离线评估流水线开发工作',
    ].join('\n');
    assert.equal(formatJdForDisplay(unequalMediumLines), unequalMediumLines);
  });
});

describe('轻卡片动作、更多菜单分组、表单与导航定位契约', () => {
  it('生成明确动作与预测下阶段，清理常驻提示并仅在低辨识岗位突出补资料', () => {
    installDomGlobals();
    const baseline = createDesignBaselineJobs();
    const qinghe = baseline[0]!;
    const linkOnly = baseline[3]!;

    assert.deepEqual(
      getContextualJobActions(qinghe).map((a) => a.label),
      ['二面已面', '已挂'],
    );

    const afterInterviewJob: JobCardData = {
      ...qinghe,
      steps: [
        ...qinghe.steps.slice(0, 2),
        { ...qinghe.steps[2]!, kind: 'interview', roundLabel: '二面', status: 'completed' },
      ],
    };
    assert.deepEqual(
      getContextualJobActions(afterInterviewJob).map((a) => ({ label: a.label, primary: a.primary })),
      [
        { label: '下轮面试', primary: true },
        { label: 'OC', primary: false },
        { label: '已挂', primary: false },
      ],
    );

    const pendingAssess: JobCardData = {
      id: 'a1',
      version: 1,
      company: '星辰',
      position: '前端',
      starred: false,
      result: null,
      steps: [{ id: 's1', kind: 'assessment', completed: false }],
    };
    assert.deepEqual(
      getContextualJobActions(pendingAssess).map((a) => a.label),
      ['笔试完成', '已挂'],
    );

    const offerNoDeadline: JobCardData = {
      id: 'o1',
      version: 1,
      company: '拾光数据',
      position: '数据工程',
      starred: false,
      result: null,
      steps: [{ id: 'os1', kind: 'written_offer' }],
    };
    assert.deepEqual(
      getContextualJobActions(offerNoDeadline).map((a) => ({ kind: a.kind, label: a.label })),
      [
        { kind: 'edit-step', label: '答复期限' },
        { kind: 'set-result', label: '已挂' },
      ],
    );

    const board = createDesktopJobBoard({
      jobs: [qinghe, linkOnly, offerNoDeadline],
      callbacks: {
        onRequestEditDetails() {},
        onRequestAddStep() {},
        onRequestEditStep() {},
        onRemoveLatestStep() {},
        onSetResult() {},
      },
    });
    const el = board.element as unknown as MockElement;
    const qingheCard = el.querySelector('[data-job-id="qinghe"]')!;
    const linkCard = el.querySelector('[data-job-id="link-42"]')!;
    const offerCard = el.querySelector('[data-job-id="o1"]')!;

    assert.equal(qingheCard.querySelector('[data-action="edit-details"]'), null);
    assert.ok(linkCard.querySelector('[data-action="edit-details"].is-supplement-highlight'));
    assert.equal(offerCard.querySelector('.zj-action-hint'), null);
    assert.ok(offerCard.querySelector('[data-action="add-offer-deadline"]'));
    assert.equal(
      qingheCard.querySelector('[data-action="set-result-rejected"]')?.textContent,
      '已挂',
    );
    assert.equal(
      qingheCard.querySelector('[data-action="set-result-rejected"]')?.getAttribute('aria-label'),
      '已挂 · 青禾科技',
    );

    const moreBtn = qingheCard.querySelector('[data-action="open-more-menu"]')!;
    moreBtn.click();
    const menu = el.querySelector('.zj-menu-popover')!;
    assert.ok(menu);
    assert.ok(menu.textContent.includes('进展与节点'));
    assert.ok(menu.textContent.includes('岗位资料'));
    assert.ok(menu.textContent.includes('申请结果'));
    assert.equal(menu.querySelector('[data-action="other-progress"]')?.textContent, '其他进展');
    assert.equal(
      menu.querySelector('[data-action="other-progress"]')?.getAttribute('aria-label'),
      '登记其他进展',
    );
    assert.ok(menu.querySelector('[data-action="edit-current-step"]'));
    assert.equal(
      menu.querySelector('[data-action="remove-latest-step"]')?.textContent,
      '撤回二面',
    );
    assert.equal(
      menu.querySelector('[data-action="menu-edit-details"]')?.textContent,
      '编辑资料',
    );
    assert.equal(
      menu.querySelector('[data-action="set-result-rejected"]'),
      null,
      '跟进中岗位「更多」菜单不重复展示「已挂」',
    );
    assert.equal(
      menu.querySelector('[data-action="set-result-declined"]')?.textContent,
      '已拒',
    );
    assert.equal(
      menu.querySelector('[data-action="set-result-declined"]')?.getAttribute('aria-label'),
      '已拒，我主动拒绝',
    );

    // 已结束岗位在「更多」菜单中仍保留「已挂」「已拒」「恢复跟进」以便更正
    const endedBoard = createDesktopJobBoard({
      jobs: [baseline[1]!],
      callbacks: {
        onRequestEditDetails() {},
        onSetResult() {},
      },
    });
    const endedEl = endedBoard.element as unknown as MockElement;
    endedEl.querySelector('[data-action="open-more-menu"]')!.click();
    const endedMenu = endedEl.querySelector('.zj-menu-popover')!;
    assert.equal(endedMenu.querySelector('[data-action="set-result-rejected"]')?.textContent, '已挂');
    assert.equal(endedMenu.querySelector('[data-action="set-result-declined"]')?.textContent, '已拒');
    assert.equal(endedMenu.querySelector('[data-action="clear-result"]')?.textContent, '恢复跟进');
  });

  it('日期时间表单保持简洁对齐标签，工作台移除私有站点角标且导航定位来源节点', async () => {
    installDomGlobals();
    const stepDialog = createStepFormDialog(() => true);
    const dialogEl = stepDialog.dialog as unknown as MockElement;
    assert.ok(dialogEl.textContent.includes('日期'));
    assert.ok(dialogEl.textContent.includes('时间'));
    assert.equal(dialogEl.querySelector('[aria-label="日期（可选）"]')?.name, 'date');
    assert.equal(dialogEl.querySelector('[aria-label="时间（可选）"]')?.name, 'clock');
    assert.equal(dialogEl.textContent.includes('具体时刻（留空则只保留日期）'), false);

    const desktopNav = createScheduleNavBar({
      activePage: 'board',
      onSelectPage() {},
    });
    const desktopTabs = (desktopNav.element as unknown as MockElement).querySelectorAll('[data-action="switch-view"]');
    assert.deepEqual(
      desktopTabs.map((b) => b.dataset.page),
      ['board', 'schedule'],
    );

    const baseline = createDesignBaselineJobs();
    const desktop = createDesktopJobBoard({ jobs: baseline });
    const timerRef = { timer: null as ReturnType<typeof setTimeout> | null };
    const found = locateJobAndStep(desktop.element, 'qinghe', 'qinghe-s3', timerRef);
    assert.equal(found, true);
    const desktopEl = desktop.element as unknown as MockElement;
    assert.equal(desktopEl.querySelector('[data-job-id="qinghe"]')?.dataset.located, 'true');
    assert.equal(desktopEl.querySelector('[data-step-id="qinghe-s3"]')?.dataset.located, 'true');
    if (timerRef.timer) clearTimeout(timerRef.timer);

    const mem = createMemoryDomainStore();
    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: mem.store, forceDevice: 'mobile' });
    await new Promise((r) => setTimeout(r, 20));
    const root = container as unknown as MockElement;
    assert.equal(root.querySelector('.zj-app-adapter-tag'), null);
    assert.equal(root.querySelector('.zj-app-topbar [data-action="add-job"]'), null);
    assert.ok(root.querySelector('.zj-jobs-section .zj-section-heading [data-action="add-job"]'));
    assert.equal(root.querySelectorAll('[data-action="add-job"]').length, 1);
    assert.equal(app.getActivePage(), 'board');
    app.setActivePage('schedule');
    assert.ok(root.querySelector('.zj-agenda-section'));
    root.querySelector('[data-schedule-view="calendar"]')!.click();
    assert.equal(app.getScheduleView(), 'calendar');
    assert.equal(app.getActivePage(), 'schedule');
    assert.equal(root.querySelector('[data-action="add-job"]'), null);
    app.setActivePage('schedule', 'timeline');
    assert.equal(app.getActivePage(), 'schedule');
    assert.equal(root.querySelector('[data-action="add-job"]'), null);
    app.destroy();
  });

  it('书面 Offer 答复期限在近期安排、岗位月历与跨岗位时间线均使用琥珀色 deadline 语义与「答复截至」文案', () => {
    installDomGlobals();
    const offerJob: JobCardData = {
      id: 'offer-job-1',
      version: 1,
      company: '拾光数据',
      position: '数据工程师',
      starred: false,
      result: null,
      steps: [
        {
          id: 'offer-step-1',
          kind: 'written_offer',
          deadline: { precision: 'datetime', date: '2026-12-07', time: '18:00' },
        },
      ],
    };

    const agenda = createAgendaSection({ jobs: [offerJob] });
    const agendaEl = agenda.element as unknown as MockElement;
    const agendaRow = agendaEl.querySelector('.zj-agenda-row')!;
    assert.ok(agendaRow.classList.contains('is-deadline'));
    assert.ok(agendaRow.textContent.includes('答复截至'));

    const state = createScheduleViewState(new Date(2026, 11, 7));
    const cal = createCalendarView([offerJob], state, () => {}) as unknown as MockElement;
    const calChip = cal.querySelector('.zj-cal-chip')!;
    assert.ok(calChip.classList.contains('is-deadline'));
    assert.equal(calChip.classList.contains('is-offer'), false);
    const calDot = cal.querySelector('.zj-cal-dot')!;
    assert.ok(calDot.classList.contains('is-deadline'));
    const calEventBtn = cal.querySelector('.zj-schedule-event-btn')!;
    assert.ok(calEventBtn.classList.contains('is-deadline'));
    assert.equal(calEventBtn.classList.contains('is-offer'), false);
    assert.ok(calEventBtn.textContent.includes('书面 Offer · 答复截至'));

    const timeline = createScheduleTimelineView([offerJob], state, () => {}) as unknown as MockElement;
    const timelineNode = timeline.querySelector('.zj-st-node')!;
    assert.ok(timelineNode.classList.contains('is-deadline'));
    assert.equal(timelineNode.classList.contains('is-offer'), false);
  });

  it('精简卡片统一提供详情，链接岗位保留主链接', () => {
    installDomGlobals();
    const linkWithMeta: JobCardData = {
      id: 'link-meta',
      version: 1,
      company: '',
      position: '',
      url: 'https://jobs.example.com/p/99',
      location: '上海',
      salary: '30k-45k',
      jd: '负责前端架构建设',
      starred: false,
      result: null,
      steps: [],
    };
    const badUrlNoMeta: JobCardData = {
      id: 'bad-url',
      version: 1,
      company: '极光云',
      position: '前端工程师',
      url: 'javascript:alert(1)',
      starred: false,
      result: null,
      steps: [],
    };

    const desktop = createDesktopJobBoard({
      jobs: [linkWithMeta, badUrlNoMeta],
      callbacks: {
        onRequestEditDetails() {},
        onInspectDetails() {},
      },
    });
    const dEl = desktop.element as unknown as MockElement;
    const dLinkCard = dEl.querySelector('[data-job-id="link-meta"]')!;
    assert.equal(dLinkCard.querySelector('.zj-meta-line'), null);
    assert.equal(dLinkCard.querySelector('[data-action="inspect-details"]')?.textContent, '详情');
    assert.ok(dLinkCard.querySelector('[data-action="edit-details"].is-supplement-highlight'));

    const dBadCard = dEl.querySelector('[data-job-id="bad-url"]')!;
    assert.equal(dBadCard.querySelector('.zj-meta-line'), null, '无效 URL 且无其他元数据时不生成空 .zj-meta-line');

    const mobile = createMobileJobBoard({
      mode: 'timeline',
      menuContainer: 'sheet',
      jobs: [linkWithMeta, badUrlNoMeta],
      callbacks: {
        onRequestEditDetails() {},
        onInspectDetails() {},
      },
    });
    const mEl = mobile.element as unknown as MockElement;
    const mLinkCard = mEl.querySelector('[data-job-id="link-meta"]')!;
    assert.equal(mLinkCard.querySelector('.zj-meta-line'), null);
    assert.equal(mLinkCard.querySelector('[data-action="inspect-details"]')?.textContent, '详情');
    const primaryLink = mLinkCard.querySelector('.zj-link-primary')!;
    const primaryPaths = primaryLink.querySelectorAll('path').map((p) => p.attrs.get('d'));
    assert.ok(primaryPaths.includes('M7 7h10v10'), '手机仅链接主链接尾部图标应统一为 arrow-up-right');

    const mBadCard = mEl.querySelector('[data-job-id="bad-url"]')!;
    assert.equal(mBadCard.querySelector('.zj-meta-line'), null);
  });

  it('已结束岗位区分「更正结果」与「更多」触发器，菜单头部包裹防溢出', () => {
    installDomGlobals();
    const endedJob: JobCardData = {
      id: 'ended-1',
      version: 2,
      company: 'SuperLongCompanyNameWithoutSpacesForOverflowTestingPurposes',
      position: '工程师',
      starred: false,
      result: 'rejected',
      steps: [{ id: 's1', kind: 'applied' }],
    };

    const desktop = createDesktopJobBoard({
      jobs: [endedJob],
      callbacks: {
        onSetResult() {},
        onRequestEditDetails() {},
      },
    });
    const dEl = desktop.element as unknown as MockElement;
    const outcomeBtn = dEl.querySelector('[data-action="open-outcome-menu"]')!;
    const moreBtn = dEl.querySelector('[data-action="open-more-menu"]')!;
    assert.ok(outcomeBtn);
    assert.ok(moreBtn);
    assert.equal(outcomeBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false');

    outcomeBtn.click();
    assert.equal(outcomeBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false');
    let menu = dEl.querySelector('.zj-menu')!;
    assert.ok(menu.querySelector('.zj-menu-head-text'));
    assert.ok(menu.textContent.includes('更正'));

    moreBtn.click();
    assert.equal(outcomeBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'true');
    menu = dEl.querySelector('.zj-menu')!;
    assert.ok(menu.querySelector('[data-action="menu-edit-details"]'));

    moreBtn.click();
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(dEl.querySelector('.zj-menu'), null);
  });

  it('时间线定位早期节点后保持目标偏移不被初始化重置，跨岗位时间线窗口外行提供跳转提示', async () => {
    installDomGlobals();
    const multiStepJob: JobCardData = {
      id: 'multi-1',
      version: 1,
      company: '青禾科技',
      position: '后端工程师',
      starred: false,
      result: null,
      steps: [
        { id: 'st-1', kind: 'applied' },
        {
          id: 'st-2',
          kind: 'interview',
          roundLabel: '一面',
          status: 'completed',
          scheduledAt: { precision: 'date', date: '2026-10-01' },
        },
        {
          id: 'st-3',
          kind: 'interview',
          roundLabel: '二面',
          status: 'completed',
          scheduledAt: { precision: 'date', date: '2026-12-01' },
        },
        {
          id: 'st-4',
          kind: 'interview',
          roundLabel: '三面',
          status: 'pending',
          scheduledAt: { precision: 'date', date: '2026-12-10' },
        },
      ],
    };

    const scrollStates = new Map<string, TimelineScrollState>();
    let rafCallback: (() => void) | null = null;
    (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: () => void) => {
      rafCallback = cb;
      return 1;
    };
    try {
      const shell = createJobTimeline(multiStepJob, undefined, {
        scrollStates,
        initialLocateStepId: 'st-1',
      }) as unknown as MockElement;
      const wrap = shell.querySelector('.zj-timeline-wrap')!;
      wrap.clientWidth = 260;
      wrap.scrollWidth = 600;
      assert.ok(rafCallback, '应注册首次布局同步帧');
      (rafCallback as () => void)();

      assert.equal(scrollStates.get('multi-1')?.offsetFromEndPx, 340, '早期首节点应保持在最左侧偏移而非重置为 0');
      assert.equal(wrap.scrollLeft, 0);
      assert.equal(shell.querySelector('[data-action="timeline-earlier"]')?.hidden, true);
      assert.equal(shell.querySelector('[data-action="timeline-latest"]')?.hidden, false);
    } finally {
      delete (globalThis as Record<string, unknown>).requestAnimationFrame;
    }

    // 跨岗位时间线窗口外行引导
    const state = createScheduleViewState(new Date(2026, 11, 7));
    const outOfWindowJob: JobCardData = {
      ...multiStepJob,
      steps: [
        {
          id: 'st-early',
          kind: 'interview',
          roundLabel: '一面',
          status: 'pending',
          scheduledAt: { precision: 'date', date: '2026-10-15' },
        },
      ],
    };
    const stView = createScheduleTimelineView([outOfWindowJob], state, () => {}) as unknown as MockElement;
    const outRow = stView.querySelector('.zj-st-row.is-out-of-window');
    assert.ok(outRow, '窗口外有日程的行应标出 is-out-of-window');
    const jumpBtn = outRow!.querySelector('[data-action="jump-to-offwindow-date"]')!;
    assert.ok(jumpBtn.textContent.includes('10/15 有日程'));
    jumpBtn.click();
    assert.equal(stView.querySelector('.zj-st-row.is-out-of-window'), null, '点击跳转后该日程进入当前窗口');
    assert.ok(stView.querySelector('.zj-st-node[data-step-id="st-early"]'));
  });

  it('跨岗位时间线默认隐藏已结束（已挂/已拒）岗位，并可通过「显示已结束」开关切换查看', () => {
    installDomGlobals();
    const activeJob: JobCardData = {
      id: 'st-active',
      company: '进行中公司',
      position: '前端',
      starred: false,
      result: null,
      version: 1,
      steps: [
        {
          id: 'st-active-1',
          kind: 'interview',
          roundLabel: '一面',
          status: 'pending',
          scheduledAt: { date: '2026-12-08', time: '14:00', precision: 'datetime' },
        },
      ],
    };
    const failedJob: JobCardData = {
      id: 'st-failed',
      company: '已挂公司',
      position: '后端',
      starred: false,
      result: 'rejected',
      version: 1,
      steps: [
        {
          id: 'st-failed-1',
          kind: 'interview',
          roundLabel: '一面',
          status: 'completed',
          scheduledAt: { date: '2026-12-08', time: '10:00', precision: 'datetime' },
        },
      ],
    };
    const state = createScheduleViewState(new Date(2026, 11, 7));
    assert.equal(state.hideEndedInTimeline, true);

    const stView = createScheduleTimelineView(
      [activeJob, failedJob],
      state,
      () => {},
    ) as unknown as MockElement;
    assert.ok(stView.querySelector('.zj-st-row[data-job-id="st-active"]'));
    assert.equal(stView.querySelector('.zj-st-row[data-job-id="st-failed"]'), null);

    const toggleBtn = stView.querySelector('[data-action="timeline-toggle-ended"]')!;
    assert.equal(toggleBtn.textContent, '显示已结束');
    assert.equal(toggleBtn.getAttribute('aria-pressed'), 'false');

    toggleBtn.click();
    assert.equal(state.hideEndedInTimeline, false);
    assert.ok(stView.querySelector('.zj-st-row[data-job-id="st-failed"] .zj-st-node.is-ended'));
    const updatedToggle = stView.querySelector('[data-action="timeline-toggle-ended"]')!;
    assert.equal(updatedToggle.textContent, '隐藏已结束');
    assert.equal(updatedToggle.getAttribute('aria-pressed'), 'true');
  });

  it('手机底部面板支持 aria-modal/inert/聚焦与 update 清理，日历 ARIA 与局部重绘保持焦点，校验失败聚焦输入项', () => {
    installDomGlobals();
    const baseline = createDesignBaselineJobs();
    const mobile = createMobileJobBoard({
      mode: 'timeline',
      menuContainer: 'sheet',
      jobs: baseline,
      callbacks: {
        onRequestAddStep() {},
        onRequestEditDetails() {},
        onSetResult() {},
      },
    });
    const mEl = mobile.element as unknown as MockElement;
    const moreBtn = mEl.querySelector('[data-job-id="qinghe"] [data-action="open-more-menu"]')!;
    moreBtn.focus();
    moreBtn.click();

    const list = mEl.querySelector('.zj-mobile-list')!;
    const sheet = mEl.querySelector('.zj-menu-sheet')!;
    assert.equal(sheet.getAttribute('aria-modal'), 'true');
    assert.equal(list.inert, true);
    assert.equal(list.getAttribute('aria-hidden'), 'true');
    const activeAfterOpen = (document as unknown as { activeElement: MockElement }).activeElement;
    assert.ok(sheet.contains(activeAfterOpen), '打开底部面板后焦点应进入面板内部');

    mEl.dispatch('keydown', { key: 'Escape' });
    assert.equal(mEl.querySelector('.zj-menu-sheet'), null);
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.dataset.action,
      'open-more-menu',
      '关闭底部面板后焦点应回到原触发按钮',
    );

    // 打开面板时若目标岗位被移除，update() 应同步清理失效菜单状态
    mEl.querySelector('[data-job-id="qinghe"] [data-action="open-more-menu"]')!.click();
    assert.ok(mEl.querySelector('.zj-menu-sheet'));
    mobile.update({
      mode: 'timeline',
      menuContainer: 'sheet',
      jobs: baseline.filter((j) => j.id !== 'qinghe'),
    });
    assert.equal(mEl.querySelector('.zj-menu-sheet'), null);

    // 日历 ARIA grid/row/columnheader/gridcell 语义与切月/选日焦点保持
    const calState = createScheduleViewState(new Date(2026, 10, 27));
    const cal = createCalendarView(baseline, calState, () => {}) as unknown as MockElement;
    const grid = cal.querySelector('[role="grid"]')!;
    const rows = grid.querySelectorAll('[role="row"]');
    assert.ok(rows.length >= 5);
    assert.equal(rows[0]!.querySelectorAll('[role="columnheader"]').length, 7);
    assert.equal(rows[1]!.querySelectorAll('[role="gridcell"]').length, 7);

    const nextMonthBtn = cal.querySelector('[data-action="calendar-next-month"]')!;
    nextMonthBtn.focus();
    nextMonthBtn.click();
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.dataset.action,
      'calendar-next-month',
      '日历切月重绘后应保持焦点在按钮上',
    );

    // 视图导航与设置面板局部重绘保持焦点，隐藏文件输入 tabIndex = -1
    const nav = createScheduleNavBar({
      activePage: 'board',
      onSelectPage() {},
    });
    const navEl = nav.element as unknown as MockElement;
    const calTab = navEl.querySelector('[data-page="schedule"]')!;
    calTab.focus();
    nav.update({ activePage: 'schedule', onSelectPage() {} });
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.dataset.page,
      'schedule',
    );

    const backup = createBackupPanel({
      jobCount: 1,
      onExport: async () => ({ ok: true, message: 'ok' }),
      onImport: async () => ({ ok: true, message: 'ok' }),
    });
    const backupEl = backup.element as unknown as MockElement;
    const fileInput = backupEl.querySelector('input[type="file"]')!;
    assert.equal(fileInput.tabIndex, -1);

    const layoutPanel = createLayoutPreferencesPanel({
      preferences: defaultBoardPreferences(),
      activeDevice: 'desktop',
      onSavePreferencesPatch() {},
    });
    const layoutEl = layoutPanel.element as unknown as MockElement;
    const mobileScopeBtn = layoutEl.querySelector('[data-scope="mobile"]')!;
    mobileScopeBtn.focus();
    mobileScopeBtn.click();
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.dataset.scope,
      'mobile',
    );

    // 桌面卡命令更新后按钮变化时平稳降级焦点至新主按钮
    const desktop = createDesktopJobBoard({ jobs: [baseline[0]!] });
    const dEl = desktop.element as unknown as MockElement;
    const completeBtn = dEl.querySelector('[data-action="complete-interview"]')!;
    completeBtn.focus();
    const updatedQinghe: JobCardData = {
      ...baseline[0]!,
      steps: [
        ...baseline[0]!.steps.slice(0, 2),
        { ...baseline[0]!.steps[2]!, kind: 'interview', roundLabel: '二面', status: 'completed' },
      ],
    };
    desktop.update({ jobs: [updatedQinghe] });
    const focusedAfterCmd = (document as unknown as { activeElement: MockElement }).activeElement;
    assert.equal(focusedAfterCmd.dataset.action, 'log-interview');

    // 表单校验失败聚焦对应输入项，关闭返回触发按钮
    const triggerBtn = new MockElement('button') as unknown as HTMLElement;
    const jobDialog = createJobFormDialog(() => true);
    jobDialog.openCreate(triggerBtn);
    const form = (jobDialog.dialog as unknown as MockElement).querySelector('form')!;
    form.dispatch('submit');
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.name,
      'company',
      '缺少公司与链接时应聚焦公司输入框',
    );
    jobDialog.close();
    assert.equal(
      (document as unknown as { activeElement: unknown }).activeElement,
      triggerBtn,
    );

    const stepDialog = createStepFormDialog(() => true);
    stepDialog.openCreate(baseline[0]!, triggerBtn);
    const sDialogEl = stepDialog.dialog as unknown as MockElement;
    const clockInput = sDialogEl.querySelector('input[name="clock"]')!;
    clockInput.value = '14:00';
    sDialogEl.querySelector('form')!.dispatch('submit');
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.name,
      'date',
      '只填时刻未填日期校验失败时应聚焦日期输入框',
    );
  });

  it('快捷动作防连点与横幅刷新防重：慢请求期间重复点击不发送并发重复命令', async () => {
    installDomGlobals();
    const mem = createMemoryDomainStore();
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'lock-job-1',
      input: { company: '青禾科技', position: '后端工程师' },
    });
    await mem.store.submitJobCommand({
      kind: 'log-step',
      jobId: 'lock-job-1',
      expectedVersion: 1,
      nodeId: 'lock-step-1',
      step: { kind: 'interview', round: '一面' },
    });

    let releaseCommand: (() => void) | null = null;
    let releaseListJobs: (() => void) | null = null;
    let listJobsCalls = 0;
    const baseStore = mem.store;
    const slowStore: JobBoardStore = {
      ...baseStore,
      async listJobs() {
        listJobsCalls += 1;
        if (releaseListJobs) {
          await new Promise<void>((resolve) => {
            const prev = releaseListJobs;
            releaseListJobs = () => {
              prev?.();
              resolve();
            };
          });
        }
        return baseStore.listJobs();
      },
      async submitJobCommand(cmd) {
        if (cmd.kind === 'update-step') {
          await new Promise<void>((resolve) => {
            releaseCommand = resolve;
          });
        }
        return baseStore.submitJobCommand(cmd);
      },
    };

    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: slowStore, forceDevice: 'desktop' });
    await new Promise((r) => setTimeout(r, 20));
    const root = container as unknown as MockElement;
    const prevCmdCount = mem.commands.length;

    const completeBtn = root.querySelector('[data-job-id="lock-job-1"] [data-action="complete-interview"]')!;
    completeBtn.click();
    completeBtn.click();
    root.querySelector('[data-job-id="lock-job-1"] [data-action="toggle-star"]')!.click();

    assert.equal(mem.commands.length, prevCmdCount, '尚未释放前不应发出第二笔并发提交；首笔正等待锁');
    assert.equal(completeBtn.getAttribute('aria-busy'), 'true');
    releaseCommand!();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(mem.commands.length, prevCmdCount + 1, '首笔完成后总提交数应仅为 1');
    assert.equal(root.querySelector('.zj-feedback-banner')!.dataset.tone, 'saved');

    // 测试刷新防重：先触发一次未知回应显示刷新按钮，再在慢 listJobs 期间连点刷新
    mem.setForceUnconfirmedOnce();
    root.querySelector('[data-job-id="lock-job-1"] [data-action="toggle-star"]')!.click();
    await new Promise((r) => setTimeout(r, 20));
    const banner = root.querySelector('.zj-feedback-banner')!;
    assert.equal(banner.dataset.tone, 'unknown');

    const callsBeforeRefresh = listJobsCalls;
    let resolveSlowRefresh!: () => void;
    releaseListJobs = () => resolveSlowRefresh();
    const slowRefreshPromise = new Promise<void>((r) => {
      resolveSlowRefresh = r;
    });
    const origList = slowStore.listJobs;
    slowStore.listJobs = async () => {
      listJobsCalls += 1;
      await slowRefreshPromise;
      return baseStore.listJobs();
    };

    const bannerRefreshBtn = banner.querySelector('[data-action="refresh-from-banner"]')!;
    bannerRefreshBtn.click();
    assert.equal(bannerRefreshBtn.disabled, true);
    bannerRefreshBtn.click();
    root.querySelector('[data-action="refresh-board"]')!.click();
    assert.equal(listJobsCalls, callsBeforeRefresh + 1, '刷新进行中再次点击不应重发 listJobs');

    resolveSlowRefresh();
    slowStore.listJobs = origList;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(bannerRefreshBtn.disabled, false);
    app.destroy();
  });

  it('导入确认时若旧刷新尚未结束，等旧快照返回后重新读取导入的岗位且跳过布局偏好', async () => {
    installDomGlobals();
    const { store } = createMemoryDomainStore();
    let jobReads = 0;
    let preferenceReads = 0;
    let finishOldRead!: () => void;
    const oldReadGate = new Promise<void>(resolve => { finishOldRead = resolve; });
    const appStore: JobBoardStore = {
      ...store,
      async listJobs() {
        jobReads++;
        const snapshot = await store.listJobs();
        if (jobReads === 2) await oldReadGate;
        return snapshot;
      },
      getPreferences() {
        preferenceReads++;
        return store.getPreferences();
      },
      async importBackup() {
        await store.submitJobCommand({
          kind: 'create-job', jobId: 'restored-job', input: { company: '恢复岗位', position: '开发' },
        });
        return { status: 'confirmed' };
      },
    };
    const root = new MockElement('div');
    const app = createJobBoardApp({ container: root as unknown as HTMLElement, store: appStore, forceDevice: 'desktop' });
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      const oldRefresh = app.refresh();
      const input = root.querySelector('input[type="file"]')!;
      Object.assign(input, { files: [{ text: async () => '{}' }] });
      input.dispatch('change');
      await new Promise<void>(resolve => setImmediate(resolve));
      const imported = await store.getJob('restored-job');
      assert.ok(imported.ok && imported.value?.id === 'restored-job');
      assert.equal(jobReads, 2);
      finishOldRead();
      await oldRefresh;
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.deepEqual(app.getJobs().map(job => job.id), ['restored-job']);
      assert.equal(jobReads, 3);
      assert.equal(preferenceReads, 0);
      assert.equal(root.querySelector('.zj-feedback-banner')!.dataset.tone, 'saved');
    } finally {
      finishOldRead();
      app.destroy();
    }
  });

  it('宽桌面隐藏全部模块保留右栏月历，恢复共用布局非乐观提示，非空导入前置提示与部分读取/导入后刷新失败反馈正确', async () => {
    installDomGlobals();
    const mem = createMemoryDomainStore();
    const prefsHideAll: BoardPreferences = {
      ...defaultBoardPreferences(),
      shared: {
        modules: [
          { id: 'jobs', visible: false },
          { id: 'schedule', visible: false },
        ],
      },
    };
    await mem.store.savePreferences({ shared: prefsHideAll.shared });

    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: mem.store, forceDevice: 'desktop' });
    await new Promise((r) => setTimeout(r, 20));
    const root = container as unknown as MockElement;
    assert.ok(root.querySelector('.zj-jobs-section'));
    assert.equal(root.querySelector('[data-scope="mobile"]'), null);
    assert.ok(root.querySelector('.zj-workspace-calendar .zj-calendar-view'), '宽桌面全隐藏模块时右侧仍应保留月历');
    app.destroy();

    // 恢复共用布局：失败时不乐观提示「已恢复沿用共用布局」
    const overriddenPrefs: BoardPreferences = {
      ...defaultBoardPreferences(),
      mobile: {
        overridden: true,
        layout: {
          modules: [
            { id: 'schedule', visible: true },
            { id: 'jobs', visible: true },
          ],
        },
      },
    };
    const layoutPanelFail = createLayoutPreferencesPanel({
      preferences: overriddenPrefs,
      activeDevice: 'mobile',
      onSavePreferencesPatch: async () => false,
    });
    const lpEl = layoutPanelFail.element as unknown as MockElement;
    lpEl.querySelector('[data-scope="mobile"]')!.click();
    lpEl.querySelector('[data-action="reset-device-layout"]')!.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(lpEl.textContent.includes('已恢复沿用共用布局'), false);
    assert.ok(lpEl.textContent.includes('未确认'));

    // 非空看板导入前置提示
    const nonEmptyBackup = createBackupPanel({
      jobCount: 3,
      onExport: async () => ({ ok: true, message: 'ok' }),
      onImport: async () => ({ ok: true, message: 'ok' }),
    });
    const nbEl = nonEmptyBackup.element as unknown as MockElement;
    assert.ok(nbEl.querySelector('.zj-backup-limit-hint')?.textContent.includes('已有 3 份岗位'));

    // 旧偏好不可用也不影响岗位读取
    const partialFailStore: JobBoardStore = {
      ...mem.store,
      async getPreferences() {
        return {
          ok: false,
          failure: { reason: 'unknown', message: '偏好存储暂不可用' },
        };
      },
    };
    const container2 = new MockElement('div') as unknown as HTMLElement;
    const app2 = createJobBoardApp({ container: container2, store: partialFailStore, forceDevice: 'desktop' });
    await new Promise((r) => setTimeout(r, 20));
    const root2 = container2 as unknown as MockElement;
    const banner2 = root2.querySelector('.zj-feedback-banner')!;
    assert.notEqual(banner2.dataset.tone, 'failed');
    assert.ok(root2.querySelector('.zj-jobs-section'));
    app2.destroy();

    // 备份导入成功但紧随 refresh() 失败时，不覆盖失败横幅
    let failNextList = false;
    const importRefreshFailStore: JobBoardStore = {
      ...mem.store,
      async listJobs() {
        if (failNextList) {
          return {
            ok: false,
            failure: { reason: 'unknown', message: '导入后重读失败' },
          };
        }
        return mem.store.listJobs();
      },
      async importBackup() {
        failNextList = true;
        return { status: 'confirmed', importedCount: 1 };
      },
    };
    const container3 = new MockElement('div') as unknown as HTMLElement;
    const app3 = createJobBoardApp({ container: container3, store: importRefreshFailStore, forceDevice: 'desktop' });
    await new Promise((r) => setTimeout(r, 20));
    const root3 = container3 as unknown as MockElement;
    const fileInput3 = root3.querySelector('input[type="file"]')! as unknown as {
      files: Array<{ text: () => Promise<string> }>;
      dispatch: (type: string) => void;
    };
    fileInput3.files = [{ text: async () => '{}' }];
    fileInput3.dispatch('change');
    await new Promise((r) => setTimeout(r, 20));
    const banner3 = root3.querySelector('.zj-feedback-banner')!;
    assert.equal(banner3.dataset.tone, 'failed');
    assert.ok(banner3.textContent.includes('导入后重读失败'));
    app3.destroy();
  });

  it('窄桌面与手机月历均使用主导航返回岗位，不重复渲染返回头栏', async () => {
    installDomGlobals();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.matchMedia = () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    });

    const mem = createMemoryDomainStore();
    const desktopContainer = new MockElement('div') as unknown as HTMLElement;
    const desktopApp = createJobBoardApp({
      container: desktopContainer,
      store: mem.store,
      forceDevice: 'desktop',
    });
    await new Promise((r) => setTimeout(r, 20));
    const desktopRoot = desktopContainer as unknown as MockElement;
    desktopApp.setActivePage('schedule', 'calendar');
    assert.equal(desktopApp.getActivePage(), 'schedule');
    assert.ok(desktopRoot.querySelector('.zj-schedule-page.is-calendar'));
    assert.equal(
      desktopRoot.querySelector('.zj-schedule-page-head'),
      null,
      '窄桌面顶栏已包含视图切换导航，日历页不应重复渲染 .zj-schedule-page-head',
    );
    desktopApp.destroy();

    const mobileContainer = new MockElement('div') as unknown as HTMLElement;
    const mobileApp = createJobBoardApp({
      container: mobileContainer,
      store: mem.store,
      forceDevice: 'mobile',
    });
    await new Promise((r) => setTimeout(r, 20));
    const mobileRoot = mobileContainer as unknown as MockElement;
    mobileApp.setActivePage('schedule', 'calendar');
    assert.equal(mobileApp.getActivePage(), 'schedule');
    assert.equal(mobileRoot.querySelector('.zj-schedule-page-head'), null);
    assert.ok(mobileRoot.querySelector('.zj-schedule-page.is-calendar'));
    mobileApp.destroy();
  });

  it('宽桌面侧栏月历固定排在选中日安排之前且不再注入 --zj-agenda-rows 占位', () => {
    installDomGlobals();
    const baseline = createDesignBaselineJobs();
    const calState = createScheduleViewState(new Date(2026, 10, 27));
    const sidebarCal = createCalendarView(baseline, calState, () => {}, 'sidebar') as unknown as MockElement;
    assert.deepEqual(
      sidebarCal.children.map((child) => child.className),
      ['zj-cal-head', 'zj-cal-grid', 'zj-cal-agenda'],
      '侧栏月历应按 head -> grid -> agenda 顺序挂载',
    );
    const agenda = sidebarCal.querySelector('.zj-cal-agenda')!;
    assert.equal(agenda.style['--zj-agenda-rows'], undefined);
  });

  it('列表排序活跃优先与新投递置顶，标记已挂沉底', async () => {
    installDomGlobals();
    const activeStar: JobCardData = {
      id: 'active-star',
      version: 1,
      company: '星标活跃',
      position: '后端',
      starred: true,
      result: null,
      steps: [],
    };
    const activeNormalNew: JobCardData = {
      id: 'active-normal-new',
      version: 1,
      company: '普通新岗',
      position: '前端',
      starred: false,
      result: null,
      steps: [],
    };
    const activeNormalOld: JobCardData = {
      id: 'active-normal-old',
      version: 1,
      company: '普通旧岗',
      position: '算法',
      starred: false,
      result: null,
      steps: [],
    };
    const endedStar: JobCardData = {
      id: 'ended-star',
      version: 1,
      company: '星标已挂',
      position: '测试',
      starred: true,
      result: 'rejected',
      steps: [],
    };
    const endedNormal: JobCardData = {
      id: 'ended-normal',
      version: 1,
      company: '普通已拒',
      position: '运维',
      starred: false,
      result: 'declined',
      steps: [],
    };

    assert.deepEqual(
      sortJobsByStar([
        endedNormal,
        activeNormalNew,
        endedStar,
        activeStar,
        activeNormalOld,
      ]).map((j) => j.id),
      ['active-star', 'active-normal-new', 'active-normal-old', 'ended-star', 'ended-normal'],
    );

    const mem = createMemoryDomainStore();
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'job-a',
      input: { company: '公司A', position: '岗位A' },
    });

    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({ container, store: mem.store, forceDevice: 'desktop' });
    await new Promise((r) => setTimeout(r, 20));
    const root = container as unknown as MockElement;

    // 新建岗位 B 后，B 应排在 A 之前
    root.querySelector('.zj-jobs-section [data-action="add-job"]')!.click();
    const jobForm = root.querySelector('dialog form')!;
    jobForm.querySelector<MockElement>('[name="company"]')!.value = '公司B';
    jobForm.querySelector<MockElement>('[name="position"]')!.value = '岗位B';
    jobForm.dispatch('submit');
    await new Promise((r) => setTimeout(r, 20));

    let cards = root.querySelectorAll('.zj-desktop-card');
    assert.deepEqual(
      cards.map((c) => c.dataset.jobId),
      [app.getJobs()[0]!.id, 'job-a'],
      '新建岗位 B 应出现在岗位 A 上方',
    );
    const jobBId = app.getJobs()[0]!.id;

    root.querySelector('[data-category="all"]')!.click();
    // 标记岗位 B 为「已挂」后，B 自动沉底至岗位 A 下方
    root.querySelector(`[data-job-id="${jobBId}"] [data-action="set-result-rejected"]`)!.click();
    await new Promise((r) => setTimeout(r, 20));
    cards = root.querySelectorAll('.zj-desktop-card');
    assert.deepEqual(
      cards.map((c) => c.dataset.jobId),
      ['job-a', jobBId],
      '已挂岗位 B 应沉底到活跃岗位 A 之后',
    );
    app.destroy();
  });

  it('跟进中与 5 类自动分类筛选、计数、空分类提示、焦点保持与日程跨分类跳转', async () => {
    installDomGlobals();
    const mem = createMemoryDomainStore();
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'cat-apply',
      input: { company: '投递公司', position: '后端' },
    });
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'cat-assess',
      input: { company: '笔试公司', position: '前端' },
    });
    await mem.store.submitJobCommand({
      kind: 'log-step',
      jobId: 'cat-assess',
      expectedVersion: 1,
      nodeId: 'cat-assess-s1',
      step: { kind: 'assessment' },
    });
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'cat-interview',
      input: { company: '面试公司', position: '全栈' },
    });
    await mem.store.submitJobCommand({
      kind: 'log-step',
      jobId: 'cat-interview',
      expectedVersion: 1,
      nodeId: 'cat-interview-s1',
      step: { kind: 'interview', round: '二面', scheduledAt: { precision: 'date', date: '2026-11-28' } },
    });
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'cat-offer',
      input: { company: '录用公司', position: '架构' },
    });
    await mem.store.submitJobCommand({
      kind: 'log-step',
      jobId: 'cat-offer',
      expectedVersion: 1,
      nodeId: 'cat-offer-s1',
      step: { kind: 'offer', replyDeadline: { precision: 'date', date: '2026-11-29' } },
    });
    await mem.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'cat-ended',
      input: { company: '结束公司', position: '测试' },
    });
    await mem.store.submitJobCommand({
      kind: 'log-step',
      jobId: 'cat-ended',
      expectedVersion: 1,
      nodeId: 'cat-ended-s1',
      step: { kind: 'interview', round: '一面' },
    });
    await mem.store.submitJobCommand({
      kind: 'record-outcome',
      jobId: 'cat-ended',
      expectedVersion: 2,
      status: 'closedByEmployer',
    });

    const sampleCards = (await mem.store.listJobs());
    assert.equal(sampleCards.ok, true);
    if (sampleCards.ok) {
      assert.equal(getJobCategory({ id: '1', version: 1, company: 'a', position: 'b', starred: false, result: null, steps: [] }), 'applying');
      assert.equal(getJobCategory({ id: '2', version: 1, company: 'a', position: 'b', starred: false, result: null, steps: [{ id: 's', kind: 'assessment', completed: false }] }), 'interviewing');
      assert.equal(getJobCategory({ id: '3', version: 1, company: 'a', position: 'b', starred: false, result: null, steps: [{ id: 's', kind: 'interview', roundLabel: '一面', status: 'completed' }] }), 'interviewing');
      assert.equal(getJobCategory({ id: '4', version: 1, company: 'a', position: 'b', starred: false, result: null, steps: [{ id: 's', kind: 'oc' }] }), 'offer');
      assert.equal(getJobCategory({ id: '5', version: 1, company: 'a', position: 'b', starred: false, result: 'declined', steps: [{ id: 's', kind: 'written_offer' }] }), 'ended');
      const testList: JobCardData[] = [
        { id: '1', version: 1, company: 'a', position: 'b', starred: false, result: null, steps: [] },
        { id: '2', version: 1, company: 'a', position: 'b', starred: false, result: null, steps: [{ id: 's', kind: 'assessment', completed: true }] },
        { id: '3', version: 1, company: 'a', position: 'b', starred: false, result: null, steps: [{ id: 's', kind: 'written_offer' }] },
      ];
      assert.equal(filterJobsByCategory(testList, 'interviewing').length, 1);
      assert.deepEqual(countJobsByCategory(testList), {
        active: 3,
        all: 3,
        applying: 1,
        interviewing: 1,
        offer: 1,
        ended: 0,
      });
    }

    const container = new MockElement('div') as unknown as HTMLElement;
    const app = createJobBoardApp({
      container,
      store: mem.store,
      forceDevice: 'desktop',
      scheduleToday: new Date(2026, 10, 29, 12, 0, 0),
    });
    await new Promise((r) => setTimeout(r, 20));
    const root = container as unknown as MockElement;

    const categoryBar = root.querySelector('.zj-category-bar')!;
    assert.ok(categoryBar);
    const chips = categoryBar.querySelectorAll('.zj-category-chip');
    assert.deepEqual(
      chips.map((c) => c.textContent),
      ['跟进中4', '全部5', '投递中1', '面试中2', 'Offer1', '已结束1'],
    );

    assert.equal(chips[0]!.getAttribute('aria-pressed'), 'true');
    assert.equal(root.querySelectorAll('.zj-desktop-card').length, 4);
    const interviewingChip = categoryBar.querySelector('[data-category="interviewing"]')!;
    interviewingChip.focus();
    interviewingChip.click();
    assert.deepEqual(
      root.querySelectorAll('.zj-desktop-card').map((c) => c.dataset.jobId),
      ['cat-interview', 'cat-assess'],
      '面试中分类应包含笔试与面试两份岗位（新投递在前）',
    );
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.dataset.focusKey,
      'category:interviewing',
      '切换分类后应保留焦点在对应标签上',
    );

    // 从月历点击 Offer 岗位安排时，自动切回「全部」并高亮定位
    const offerCalBtn = root.querySelector('.zj-workspace-calendar [data-action="locate-schedule-event"][data-job-id="cat-offer"]')!;
    offerCalBtn.click();
    assert.equal(
      root.querySelector('[data-category="all"]')!.getAttribute('aria-pressed'),
      'true',
      '跨分类定位后筛选应自动切回全部',
    );
    assert.equal(root.querySelectorAll('.zj-desktop-card').length, 5);
    assert.equal(root.querySelector('[data-job-id="cat-offer"]')?.dataset.located, 'true');

    root.querySelector('[data-action="restore-filter"]')!.click();
    assert.equal(root.querySelector('[data-category="interviewing"]')!.getAttribute('aria-pressed'), 'true');
    assert.equal(root.querySelectorAll('.zj-desktop-card').length, 2);

    // 空分类提示与「查看全部」按钮
    const memEmptyOffer = createMemoryDomainStore();
    await memEmptyOffer.store.submitJobCommand({
      kind: 'create-job',
      jobId: 'only-apply',
      input: { company: '仅投递', position: '研发' },
    });
    const containerEmpty = new MockElement('div') as unknown as HTMLElement;
    const appEmpty = createJobBoardApp({
      container: containerEmpty,
      store: memEmptyOffer.store,
      forceDevice: 'desktop',
    });
    await new Promise((r) => setTimeout(r, 20));
    const rootEmpty = containerEmpty as unknown as MockElement;
    rootEmpty.querySelector('[data-category="offer"]')!.click();
    const emptyCat = rootEmpty.querySelector('.zj-category-empty')!;
    assert.ok(emptyCat.textContent.includes('当前分类暂无岗位'));
    const resetBtn = emptyCat.querySelector('[data-action="reset-category-filter"]')!;
    resetBtn.focus();
    resetBtn.click();
    assert.equal(rootEmpty.querySelector('[data-category="all"]')!.getAttribute('aria-pressed'), 'true');
    assert.equal(
      (document as unknown as { activeElement: MockElement }).activeElement.dataset.focusKey,
      'category:all',
    );
    appEmpty.destroy();
    app.destroy();
  });

  it('normalizeCompanyGroupKey 与 buildCompanyBoardEntries 按公司归组、单岗位直出且稳定排序', () => {
    assert.equal(normalizeCompanyGroupKey('  Acme Corp  '), 'acme corp');
    assert.equal(normalizeCompanyGroupKey('   '), '');

    const makeJob = (overrides: Partial<JobCardData> & { id: string }): JobCardData => ({
      version: 1,
      company: '',
      position: '工程师',
      starred: false,
      result: null,
      steps: [],
      ...overrides,
    });

    const input: JobCardData[] = [
      makeJob({ id: 'ended-grp-1', company: '已结束集团', result: 'rejected' }),
      makeJob({ id: 'link-1', company: '', position: '', url: 'https://example.com/1' }),
      makeJob({ id: 'link-2', company: '   ', position: '', url: 'https://example.com/2' }),
      makeJob({ id: 'single-active', company: '星河智能', starred: false }),
      makeJob({ id: 'acme-1', company: '  Acme  ', starred: false }),
      makeJob({ id: 'ended-grp-2', company: '已结束集团', result: 'declined' }),
      makeJob({ id: 'acme-2', company: 'acme', starred: true }),
      makeJob({ id: 'qinghe-1', company: '青禾科技', starred: false }),
      makeJob({ id: 'qinghe-2', company: '青禾科技', result: 'rejected' }),
    ];

    const entries = buildCompanyBoardEntries(input);
    assert.deepEqual(
      entries.map((e) => (e.kind === 'group' ? `group:${e.key}` : `single:${e.job.id}`)),
      [
        'group:acme',
        'single:link-1',
        'single:link-2',
        'single:single-active',
        'group:青禾科技',
        'group:已结束集团',
      ],
    );

    const acmeGroup = entries[0]!;
    assert.equal(acmeGroup.kind, 'group');
    if (acmeGroup.kind === 'group') {
      assert.equal(acmeGroup.company, 'acme');
      assert.equal(acmeGroup.activeCount, 2);
      assert.equal(acmeGroup.endedCount, 0);
      assert.equal(acmeGroup.hasStarred, true);
      assert.equal(acmeGroup.allEnded, false);
      assert.deepEqual(
        acmeGroup.jobs.map((j) => j.id),
        ['acme-2', 'acme-1'],
        '组内岗位应先星标优先、再按原新投递顺序排列',
      );
    }

    const qingheGroup = entries[4]!;
    assert.equal(qingheGroup.kind, 'group');
    if (qingheGroup.kind === 'group') {
      assert.equal(qingheGroup.activeCount, 1);
      assert.equal(qingheGroup.endedCount, 1);
      assert.equal(qingheGroup.allEnded, false);
      assert.deepEqual(
        qingheGroup.jobs.map((j) => j.id),
        ['qinghe-1', 'qinghe-2'],
      );
    }

    const endedGroup = entries[5]!;
    assert.equal(endedGroup.kind, 'group');
    if (endedGroup.kind === 'group') {
      assert.equal(endedGroup.activeCount, 0);
      assert.equal(endedGroup.endedCount, 2);
      assert.equal(endedGroup.allEnded, true);
    }
  });

  it('按公司分组开关默认关闭、本地持久化、多岗位默认折叠、日程定位与新建自动展开及双端焦点保持', async () => {
    installDomGlobals();
    const storeMap = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storeMap.set(k, v);
      },
      removeItem: (k: string) => {
        storeMap.delete(k);
      },
      clear: () => {
        storeMap.clear();
      },
      key: (i: number) => [...storeMap.keys()][i] ?? null,
      get length() {
        return storeMap.size;
      },
    } as Storage;

    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.localStorage = mockStorage;
    (globalThis as { localStorage?: Storage }).localStorage = mockStorage;

    try {
      const mem = createMemoryDomainStore();
      await mem.store.submitJobCommand({
        kind: 'create-job',
        jobId: 'grp-link',
        input: { postingUrl: 'https://jobs.example.com/link-only' },
      });
      await mem.store.submitJobCommand({
        kind: 'create-job',
        jobId: 'grp-single',
        input: { company: '星河智能', position: '后端' },
      });
      await mem.store.submitJobCommand({
        kind: 'create-job',
        jobId: 'grp-ended-1',
        input: { company: '栖原软件', position: '平台开发' },
      });
      await mem.store.submitJobCommand({
        kind: 'record-outcome',
        jobId: 'grp-ended-1',
        expectedVersion: 1,
        status: 'closedByEmployer',
      });
      await mem.store.submitJobCommand({
        kind: 'create-job',
        jobId: 'grp-ended-2',
        input: { company: '栖原软件', position: '基础设施' },
      });
      await mem.store.submitJobCommand({
        kind: 'record-outcome',
        jobId: 'grp-ended-2',
        expectedVersion: 1,
        status: 'declinedByUser',
      });
      await mem.store.submitJobCommand({
        kind: 'create-job',
        jobId: 'grp-qh-1',
        input: { company: '青禾科技', position: '前端实习生' },
      });
      await mem.store.submitJobCommand({
        kind: 'log-step',
        jobId: 'grp-qh-1',
        expectedVersion: 1,
        nodeId: 'grp-qh-1-s1',
        step: {
          kind: 'interview',
          round: '二面',
          scheduledAt: { precision: 'datetime', date: '2026-11-27', time: '15:00', timeZone: 'Asia/Shanghai' },
        },
      });
      await mem.store.submitJobCommand({
        kind: 'create-job',
        jobId: 'grp-qh-2',
        input: { company: '青禾科技', position: '后端实习生' },
      });
      await mem.store.submitJobCommand({
        kind: 'set-star',
        jobId: 'grp-qh-2',
        expectedVersion: 1,
        starred: true,
      });

      // 让月历选中面试所在的本地日期。上海 27 日 15:00 在洛杉矶仍是 26 日。
      const interviewInstant = new Date('2026-11-27T15:00:00+08:00');
      const container = new MockElement('div') as unknown as HTMLElement;
      const app = createJobBoardApp({
        container,
        store: mem.store,
        forceDevice: 'desktop',
        scheduleToday: interviewInstant,
      });
      await new Promise((r) => setTimeout(r, 20));
      const root = container as unknown as MockElement;

      // 1. 默认关闭
      const toggleBtn = root.querySelector('[data-action="toggle-group-by-company"]')!;
      assert.equal(toggleBtn.getAttribute('aria-pressed'), 'false');
      assert.equal(root.querySelectorAll('.zj-company-group').length, 0);
      assert.equal(root.querySelectorAll('.zj-desktop-card').length, 4);

      // 2. 点击开启后持久化并保留焦点，多岗位公司默认折叠
      toggleBtn.focus();
      toggleBtn.click();
      assert.equal(storeMap.get('zakojob.ui.groupByCompany'), '1');
      assert.equal(
        root.querySelector('[data-action="toggle-group-by-company"]')!.getAttribute('aria-pressed'),
        'true',
      );
      assert.equal(
        (document as unknown as { activeElement: MockElement }).activeElement.dataset.focusKey,
        'toggle-group-by-company',
      );

      // 3. 重新挂载实例读取本地偏好并默认折叠
      app.destroy();
      const container2 = new MockElement('div') as unknown as HTMLElement;
      const app2 = createJobBoardApp({
        container: container2,
        store: mem.store,
        forceDevice: 'desktop',
        scheduleToday: interviewInstant,
      });
      await new Promise((r) => setTimeout(r, 20));
      const root2 = container2 as unknown as MockElement;

      assert.equal(
        root2.querySelector('[data-action="toggle-group-by-company"]')!.getAttribute('aria-pressed'),
        'true',
      );

      root2.querySelector('[data-category="all"]')!.click();
      const listChildren = root2.querySelector('.zj-desktop-list')!.children;
      assert.deepEqual(
        listChildren.map((el) =>
          el.classList.contains('zj-company-group')
            ? `group:${el.dataset.companyKey}`
            : `card:${el.dataset.jobId}`,
        ),
        ['group:青禾科技', 'card:grp-single', 'card:grp-link', 'group:栖原软件'],
        '活跃星标组青禾科技在前，单岗位与仅链接直出，全组已结束栖原软件沉底',
      );

      const qhGroup = root2.querySelector('.zj-company-group[data-company-key="青禾科技"]')!;
      const qhHeader = qhGroup.querySelector('.zj-company-group-header')!;
      assert.equal(qhHeader.getAttribute('aria-expanded'), 'false');
      assert.ok(qhGroup.querySelector('.zj-company-mark'));
      assert.ok(qhGroup.querySelector('.zj-company-group-star'));
      assert.ok(qhHeader.textContent.includes('2 个岗位'));
      assert.ok(qhHeader.textContent.includes('2 跟进中'));
      assert.equal(qhGroup.querySelector('.zj-company-group-body'), null);

      const endedGroupEl = root2.querySelector('.zj-company-group[data-company-key="栖原软件"]')!;
      assert.ok(endedGroupEl.classList.contains('is-ended'));
      assert.ok(endedGroupEl.querySelector('.zj-company-group-header')!.textContent.includes('2 已结束'));

      // 4. 点击展开/收起且保留键盘焦点
      qhHeader.focus();
      qhHeader.click();
      assert.equal(
        root2.querySelector('[data-company-key="青禾科技"] .zj-company-group-header')!.getAttribute('aria-expanded'),
        'true',
      );
      assert.equal(
        root2.querySelectorAll('[data-company-key="青禾科技"] .zj-desktop-card').length,
        2,
      );
      assert.equal(
        (document as unknown as { activeElement: MockElement }).activeElement.dataset.focusKey,
        'company-group:青禾科技',
      );

      root2.querySelector('[data-company-key="青禾科技"] .zj-company-group-header')!.click();
      assert.equal(
        root2.querySelector('[data-company-key="青禾科技"] .zj-company-group-header')!.getAttribute('aria-expanded'),
        'false',
      );

      // 5. 从月历定位折叠公司内的岗位时自动展开并高亮
      const calEventBtn = root2.querySelector(
        '.zj-workspace-calendar [data-action="locate-schedule-event"][data-job-id="grp-qh-1"]',
      );
      assert.ok(calEventBtn, '月历选中面试所在的本地日期后应能定位来源岗位');
      calEventBtn.click();
      assert.equal(
        root2.querySelector('[data-company-key="青禾科技"] .zj-company-group-header')!.getAttribute('aria-expanded'),
        'true',
      );
      assert.equal(root2.querySelector('[data-job-id="grp-qh-1"]')?.dataset.located, 'true');

      // 6. 新建岗位归入已折叠公司（栖原软件）时自动展开
      assert.equal(
        root2.querySelector('[data-company-key="栖原软件"] .zj-company-group-header')!.getAttribute('aria-expanded'),
        'false',
      );
      root2.querySelector('.zj-jobs-section [data-action="add-job"]')!.click();
      const jobForm = root2.querySelector('dialog form')!;
      jobForm.querySelector<MockElement>('[name="company"]')!.value = '栖原软件';
      jobForm.querySelector<MockElement>('[name="position"]')!.value = '新投递岗位';
      jobForm.dispatch('submit');
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(
        root2.querySelector('[data-company-key="栖原软件"] .zj-company-group-header')!.getAttribute('aria-expanded'),
        'true',
      );
      assert.equal(
        root2.querySelectorAll('[data-company-key="栖原软件"] .zj-desktop-card').length,
        3,
      );
      app2.destroy();

      // 7. 手机端按公司分组与折叠切换焦点保持
      const mobileContainer = new MockElement('div') as unknown as HTMLElement;
      const mobileApp = createJobBoardApp({
        container: mobileContainer,
        store: mem.store,
        forceDevice: 'mobile',
      });
      await new Promise((r) => setTimeout(r, 20));
      const mobileRoot = mobileContainer as unknown as MockElement;
      const mHeader = mobileRoot.querySelector(
        '[data-company-key="青禾科技"] .zj-company-group-header',
      )!;
      assert.equal(mHeader.getAttribute('aria-expanded'), 'false');
      mHeader.focus();
      mHeader.click();
      assert.equal(
        mobileRoot
          .querySelector('[data-company-key="青禾科技"] .zj-company-group-header')!
          .getAttribute('aria-expanded'),
        'true',
      );
      assert.equal(
        (document as unknown as { activeElement: MockElement }).activeElement.dataset.focusKey,
        'company-group:青禾科技',
      );
      mobileApp.destroy();
    } finally {
      delete win.localStorage;
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });
});
