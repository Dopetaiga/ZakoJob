/** 适配器在同一写事务中读取本场资料与回执，提交返回的增量。 */
import type { Job, JobActionFailure } from '../domain/types.ts';
import type {
  InvitationAgent, InvitationCommand, InvitationDetail, InvitationEvent, JobCommand,
} from './contract.ts';

export { invitationState } from '../domain/invitations.ts';

export interface InvitationChange {
  previous: Job | null;
  /** 岗位命令传入执行后的岗位。单独的邀请命令传入原岗位，由本操作推进版本。 */
  job: Job;
  command: JobCommand | InvitationCommand;
  detail: InvitationDetail | null;
  /** 本场次所有回执，以及实例中命中同一事件键的回执。 */
  events: readonly InvitationEvent[];
  /** 节点撤回标记独立于邀请，旧命令也须检查。 */
  withdrawn?: boolean;
  agent?: InvitationAgent;
}

export type InvitationChangeResult =
  | {
      ok: true;
      job: Job;
      detail: InvitationDetail | null;
      /** 仅返回本次需新增或更新的回执。 */
      events: InvitationEvent[];
      withdrawn: boolean;
      /** 原提交已生效，跳过所有写入。 */
      replay: boolean;
    }
  | { ok: false; failure: JobActionFailure };
