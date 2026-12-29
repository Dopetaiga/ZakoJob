import type {
  InvitationPolicy,
  InvitationPolicyCommand,
  InvitationPolicyOutcome,
  JobBoardStore,
} from '../../data/contract.ts';

type PolicyStore = Pick<JobBoardStore, 'getInvitationPolicy' | 'saveInvitationPolicy'>;

const modes = {
  suggest: '仅建议',
  confirm: '逐次确认',
  direct: '自动受限写入',
} satisfies Record<InvitationPolicy['mode'], string>;

function note(text: string): HTMLParagraphElement {
  const p = document.createElement('p');
  p.className = 'zj-settings-desc';
  p.textContent = text;
  return p;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'zj-btn';
  control.textContent = text;
  control.addEventListener('click', onClick);
  return control;
}

function grant(label: string, checked: boolean, hint: string) {
  const row = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.setAttribute('aria-label', label);
  const text = document.createElement('span');
  text.textContent = label;
  const detail = document.createElement('small');
  detail.textContent = hint;
  text.append(detail);
  row.append(input, text);
  return { row, input };
}

/** 只有绑定成功的当次响应包含密钥。保持在独立输入框中，关闭后不可重新读取。 */
function showCredential(container: HTMLElement, value: string): void {
  const input = document.createElement('input');
  input.type = 'password';
  input.autocomplete = 'off';
  input.readOnly = true;
  input.setAttribute('aria-label', '专属连接密钥');
  input.value = value;
  const reveal = button('显示密钥', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    reveal.textContent = show ? '隐藏密钥' : '显示密钥';
    if (show) {
      input.focus();
      input.select();
    }
  });
  container.append(
    note('密钥仅提供一次，请存入助手的安全凭据区，勿发到聊天。关闭设置后无法找回。'),
    input,
    reveal,
  );
}

export function createInvitationPrivacyPanel(store: PolicyStore) {
  const element = document.createElement('section');
  element.className = 'zj-settings-section zj-invitation-privacy';
  element.setAttribute('aria-label', '隐私');
  const heading = document.createElement('div');
  heading.className = 'zj-settings-section-head';
  const title = document.createElement('h3');
  title.textContent = '隐私';
  const summary = document.createElement('span');
  summary.className = 'zj-settings-badge';
  heading.append(title, summary);
  const secret = document.createElement('div');
  secret.className = 'zj-privacy-secret';
  const controls = document.createElement('fieldset');
  controls.setAttribute('aria-label', '助手权限');
  const feedback = document.createElement('p');
  feedback.setAttribute('role', 'status');
  element.append(heading, secret, controls, feedback);

  // 读写只更新本次打开的设置。重新打开时先等上次提交落定，再取站主当前权限。
  let session = 0;
  let saving: Promise<InvitationPolicyOutcome> | undefined;

  function notify(text: string, error = false): void {
    feedback.className = error ? 'zj-form-error' : 'zj-settings-desc';
    feedback.textContent = text;
  }

  function clearCredential(): void {
    const input = secret.querySelector('input');
    if (input) input.value = '';
    secret.replaceChildren();
  }

  function reset(): void {
    session++;
    clearCredential();
    controls.replaceChildren();
    controls.disabled = false;
    summary.textContent = '';
    notify('');
  }

  async function readPolicy(warning = ''): Promise<void> {
    reset();
    const current = session;
    if (!store.getInvitationPolicy || !store.saveInvitationPolicy) {
      controls.append(note('本站未提供助手授权管理，请在面试节点手动补充邀请。'));
      return;
    }
    notify('正在读取本站权限…');
    if (saving) await saving;
    if (current !== session) return;
    const read = await store.getInvitationPolicy().catch(() => null);
    if (current !== session) return;
    if (!read?.ok) {
      notify(warning + '暂时无法读取本站权限，请重试。', true);
      controls.append(button('重新读取权限', async () => {
        await readPolicy(warning);
        focusControls();
      }));
      return;
    }
    render(read.value);
    notify(warning, Boolean(warning));
  }

  function focusControls(): void {
    // 只恢复由控件重绘丢失的焦点，避免干扰已移往其他操作的用户。
    if (document.activeElement === document.body) {
      element.querySelector<HTMLElement>('button:enabled, select:enabled')?.focus();
    }
  }

  async function save(command: InvitationPolicyCommand): Promise<void> {
    if (saving || !store.saveInvitationPolicy) return;
    const current = session;
    const focused = controls.contains(document.activeElement);
    controls.disabled = true;
    notify('正在保存…');
    saving = store.saveInvitationPolicy(command).catch(() => ({ status: 'unconfirmed' as const }));
    const result = await saving;
    saving = undefined;
    if (current !== session) return;
    if (result.status !== 'confirmed') {
      const warning = result.status === 'unconfirmed'
        ? '未确认是否保存，请核对本站当前权限。'
        : result.status === 'rejected'
          ? '权限或绑定已变更，本次修改未保存，请重新核对。'
          : '未能保存，请检查网络和站主登录状态。';
      await readPolicy(warning);
    } else {
      if (command.action === 'unbind') clearCredential();
      if (command.action === 'bind' && result.credential) showCredential(secret, result.credential);
      render(result.policy);
      notify(command.action === 'unbind' ? '已解除绑定并撤销邀请授权。' : '已保存本站权限。');
    }
    if (focused) focusControls();
  }

  function render(policy: InvitationPolicy): void {
    const expectedVersion = policy.version;
    controls.replaceChildren();
    controls.disabled = false;
    summary.textContent = policy.available
      ? policy.bound ? `已绑定 · ${modes[policy.mode]}` : '未绑定'
      : '邀请写入不可用';
    if (!policy.available) {
      controls.append(note('本站暂不支持助手保存邀请，请在面试节点手动补充。'));
    } else if (!policy.bound) {
      controls.append(
        note('专属助手可分别获准保存邀请资料和邮件原文。绑定后两项默认关闭，所有助手仅可建议。'),
        button('绑定专属助手', () => void save({ action: 'bind', expectedVersion })),
      );
    } else {
      const label = document.createElement('label');
      const mode = document.createElement('select');
      mode.setAttribute('aria-label', '助手写入策略');
      for (const [value, text] of Object.entries(modes)) mode.add(new Option(text, value));
      mode.value = policy.mode;
      label.append('助手写入策略', mode);
      const fields = grant('保存邀请资料', policy.allowFields, '含会议入口、地点和准备事项');
      const message = grant('保存邮件原文', policy.allowMessage, '含主题、发件人、发送时间和完整正文');
      const apply = button('保存隐私设置', () => {
        void save({
          action: 'update', expectedVersion,
          mode: mode.value as InvitationPolicy['mode'],
          allowFields: fields.input.checked,
          allowMessage: message.input.checked,
        });
      });
      const hint = note('');
      const reflectChanges = () => {
        apply.disabled = mode.value === policy.mode && fields.input.checked === policy.allowFields &&
          message.input.checked === policy.allowMessage;
        hint.textContent = mode.value === 'suggest'
          ? '仅建议时，所有助手都不能写入。'
          : mode.value === 'confirm'
            ? '每次写入须有可信的一次性确认，无法确认时请手填。'
            : '允许受限岗位写入。只有本站专属助手可按下方权限附带邀请。';
        notify(apply.disabled ? '' : '有未保存的变更，关闭设置将放弃修改。');
      };
      for (const input of [mode, fields.input, message.input]) {
        input.addEventListener('change', reflectChanges);
      }
      reflectChanges();
      controls.append(
        label, hint, fields.row, message.row,
        note('仅限专属助手登记新面试或改期。内容保存在本站，不随备份迁移。关闭权限保留已有副本，可从信封删除单封原文或整场邀请。'),
        apply,
      );
    }
    if (policy.bound) {
      const warning = note('解除后密钥、邀请授权和未用确认立即失效，已有邀请保留。普通岗位接口恢复原权限。');
      const confirm = button('确认解除绑定', () => void save({ action: 'unbind', expectedVersion }));
      confirm.classList.add('zj-btn-danger-ghost');
      const cancel = button('取消解绑', () => {
        warning.remove();
        confirm.remove();
        cancel.remove();
        unbind.hidden = false;
        unbind.focus();
      });
      const unbind = button('解除绑定', () => {
        unbind.hidden = true;
        controls.append(warning, cancel, confirm);
        cancel.focus();
      });
      unbind.classList.add('zj-btn-danger-ghost');
      controls.append(unbind);
    }
  }

  return { element, open: () => void readPolicy(), close: reset };
}
