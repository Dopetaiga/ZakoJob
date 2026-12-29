import type { InvitationInput, InvitationTarget } from '../../data/contract.ts';

export type DemoInvitation = InvitationTarget & { invitation: InvitationInput };

function letter(
  eventId: string, subject: string, sentAt: string, body: string,
): InvitationInput {
  return {
    eventId,
    message: {
      complete: true, subject, sentAt, sender: '校招团队 <campus@example.com>',
      text: `你好，\n\n${body}\n\n祝面试顺利！\n校招团队`,
    },
  };
}

function interview(jobId: string, nodeId: string, invitation: InvitationInput): DemoInvitation {
  return { jobId, nodeId, invitation };
}

/** 虚构资料仅在面试邀请场景加载。旧地址只出现在对应原信中。 */
export function createDemoInvitations(): DemoInvitation[] {
  const current = 'https://meet.example.com/room/compute-platform-final?session=sample-long-address-for-mobile-reading-and-copying';
  return [
    interview('v04-cloud', 'v04-cloud-n3', {
      fields: { format: 'online', entryUrl: 'https://meet.example.com/room/compute-first' },
      ...letter('demo-first', '云舟智算 · 一面邀请', '2026-11-18T12:30:00+08:00',
        '一面定于北京时间 11 月 20 日 09:30。请准备一份项目介绍。\n会议入口 https://meet.example.com/room/compute-first'),
    }),
    interview('v04-cloud', 'v04-cloud-n6',
      letter('demo-original', '云舟智算 · 四面邀请', '2026-11-25T09:30:00-08:00',
        '四面安排在洛杉矶时间 11 月 26 日 16:00。\n会议入口 https://meet.example.com/room/compute-previous')),
    interview('v04-cloud', 'v04-cloud-n6', {
      fields: {
        format: 'online', platform: '云舟会议', entryUrl: current, preparation: '请准备一个平台架构案例，提前五分钟测试音视频。',
      },
      ...letter('demo-rescheduled', '云舟智算 · 四面时间与会议变更', '2026-11-25T17:00:00-08:00',
        `四面改至洛杉矶时间 11 月 26 日 18:00，原会议室已取消。\n新会议入口 ${current}\n\n请准备一个平台架构案例，提前五分钟测试音视频。`),
    }),
    interview('v04-pair', 'v04-pair-n1', {
      fields: { format: 'offline', location: '云舟园区二楼 · 榆树厅' },
      ...letter('demo-pair-first', '云舟智算 · 技术面', '2026-11-24T10:00:00+08:00',
        '推理引擎岗位的第一场技术面安排在北京时间 11 月 27 日 13:30。请到云舟园区二楼榆树厅。'),
    }),
    interview('v04-pair', 'v04-pair-n2', {
      fields: { format: 'online', entryUrl: 'https://meet.example.com/room/inference' },
      ...letter('demo-pair-second', '云舟智算 · 技术面', '2026-11-24T11:30:00+08:00',
        '同轮加试安排在北京时间 11 月 27 日 16:30。请在线上完成代码讲解。\n会议入口 https://meet.example.com/room/inference'),
    }),
    interview('v04-single', 'v04-single-n1', {
      eventId: 'demo-single', fields: { format: 'offline', location: '墨石园区一号楼前台' },
    }),
    interview('v04-completed', 'v04-completed-n1',
      letter('demo-completed', '栖原软件 · 二面邀请', '2026-11-23T09:30:00+08:00',
        '二面定于北京时间 11 月 24 日 10:30。请准备一个自动化测试案例。')),
    interview('v04-ended', 'v04-ended-n1', {
      fields: { format: 'online', entryUrl: 'https://meet.example.com/room/vision' },
      ...letter('demo-ended', '白鹭智驾 · 一面邀请', '2026-11-26T11:30:00+08:00',
        '一面时间为北京时间 11 月 27 日 15:30。\n会议入口 https://meet.example.com/room/vision'),
    }),
  ];
}
