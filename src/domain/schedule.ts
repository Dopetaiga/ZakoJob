import { isFollowingUp } from './derive.ts';
import type { Deadline, FlowNode, Job } from './types.ts';

export interface JobScheduleFilter {
  fromDate?: string;
  toDate?: string;
  kind?: 'all' | 'interview' | 'deadline';
  activeOnly?: boolean;
}

export interface JobScheduleEntry {
  jobId: string;
  nodeId: string;
  kind: 'assessment' | 'interview' | 'offer';
  label: string;
  when: Deadline;
  active: boolean;
  status: string;
}

function getScheduleEntry(job: Job, node: FlowNode): JobScheduleEntry | undefined {
  const source = { jobId: job.id, nodeId: node.id };
  const following = isFollowingUp(job);
  switch (node.kind) {
    case 'interview':
      if (!node.scheduledAt) return;
      return {
        ...source, kind: node.kind, label: node.round.trim() || '面试',
        when: node.scheduledAt, active: following && node.status === 'pending',
        status: node.status === 'pending' ? '待面试' : node.passedBy ? '已通过' : '已面',
      };
    case 'assessment':
      if (!node.deadline) return;
      return {
        ...source, kind: node.kind, label: '笔试 / 测评',
        when: node.deadline, active: following && !node.completed,
        status: node.completed ? '已完成' : '待完成',
      };
    case 'offer':
      if (!node.replyDeadline) return;
      return {
        ...source, kind: node.kind, label: '书面 Offer',
        when: node.replyDeadline, active: following, status: '答复期限',
      };
  }
}

/** 依岗位与节点原顺序列出安排。按登记日期包含两端，不换算时区，也不按当前时间推断完成。 */
export function listJobSchedule(
  jobs: readonly Job[],
  filter: JobScheduleFilter = {},
): JobScheduleEntry[] {
  const entries: JobScheduleEntry[] = [];
  for (const job of jobs) {
    for (const node of job.flow) {
      const entry = getScheduleEntry(job, node);
      if (!entry || !entry.when.date?.trim()) continue;
      if (filter.activeOnly && !entry.active) continue;
      if (filter.kind === 'interview' && entry.kind !== 'interview') continue;
      if (filter.kind === 'deadline' && entry.kind === 'interview') continue;
      if (filter.fromDate && entry.when.date < filter.fromDate) continue;
      if (filter.toDate && entry.when.date > filter.toDate) continue;
      entries.push(entry);
    }
  }
  return entries;
}
