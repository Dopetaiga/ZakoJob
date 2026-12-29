import assert from 'node:assert/strict';
import { it } from 'node:test';
import { matchJob, type Job, type JobMatchHint } from '../../src/domain/index.ts';

const names = { company: 'Pine', position: 'Developer' };
const postingUrl = 'https://jobs.example.com/Open?jobId=42&team=A';
const saved: Job = {
  id: 'saved', version: 4, profile: { postingUrl }, starred: true, outcome: null,
  flow: [{ kind: 'interview', id: 'second', round: '二面', status: 'done' }],
};
const current: Job = { ...saved, id: 'current', profile: names };
const old: Job = { ...current, id: 'old', outcome: { status: 'declinedByUser' } };

it('只收藏链接也能补资料；规范化域名，保留路径大小写、完整查询参数与片段', () => {
  const before = structuredClone(saved);
  assert.deepEqual(matchJob([saved], {
    ...names, postingUrl: ' https://JOBS.Example.COM:443/Open?jobId=42&team=A ',
  }), { kind: 'matched', candidates: [saved] });
  for (const otherUrl of [
    postingUrl.replace('Open', 'open'), postingUrl.replace('42', '43'),
    postingUrl.replace('&team=A', ''), postingUrl + '#different',
  ]) {
    assert.deepEqual(matchJob([saved], { postingUrl: otherUrl }), { kind: 'none', candidates: [] });
  }
  assert.equal(matchJob([saved], names).kind, 'none');
  assert.deepEqual(saved, before);
});

it('同名新旧申请并存只选跟进中；仅命中已结束、指定已结束 ID 都保留结果', () => {
  const jobs = [old, current];
  const before = structuredClone(jobs);
  assert.deepEqual(matchJob(jobs, { company: '  pINe ', position: 'DEVELOPER ' }),
    { kind: 'matched', candidates: [current] });
  assert.deepEqual(matchJob([old], names), { kind: 'ended', candidates: [old] });
  assert.deepEqual(matchJob(jobs, { jobId: old.id, ...names }), { kind: 'ended', candidates: [old] });
  assert.deepEqual(jobs, before);
});

it('同名、同链接或只有公司时返回可供核对的候选，指定匹配 ID 可区分同名申请', () => {
  const other = { ...current, id: 'other' };
  const designer = { ...current, id: 'design', profile: { ...names, position: 'Designer' } };
  const duplicate = { ...saved, id: 'duplicate' };
  for (const [jobs, hint] of [
    [[current, other], names], [[current, designer], { company: 'Pine' }],
    [[current], { company: 'Pine' }], [[saved, duplicate], { postingUrl }],
  ] as const) {
    assert.deepEqual(matchJob(jobs, hint), { kind: 'ambiguous', candidates: jobs });
  }
  assert.deepEqual(matchJob([current, other], { jobId: other.id, ...names }),
    { kind: 'matched', candidates: [other] });
  assert.equal(matchJob([current], designer.profile).kind, 'none');
});

it('招聘首页不足以自动选中，仅含岗位标识的查询链接仍可匹配', () => {
  for (const path of ['/', '/jobs', '/careers/', '/?utm_source=mail']) {
    const profile = { postingUrl: 'https://jobs.example.com' + path };
    assert.equal(matchJob([{ ...saved, profile }], profile).kind, 'ambiguous');
  }
  const profile = { postingUrl: 'https://jobs.example.com/?jobId=123' };
  assert.equal(matchJob([{ ...saved, profile }], profile).kind, 'matched');
});

it('同名申请要有明确链接才能消歧，不能按另一份申请缺少链接来猜测', () => {
  const known = { ...saved, profile: { ...names, postingUrl } };
  const jobs = [known, current];
  assert.deepEqual(matchJob(jobs, { ...names, postingUrl }), { kind: 'matched', candidates: [known] });
  assert.deepEqual(matchJob(jobs, { ...names, postingUrl: postingUrl + '2' }),
    { kind: 'ambiguous', candidates: jobs });
  assert.deepEqual(matchJob([current], { ...names, postingUrl }), { kind: 'matched', candidates: [current] });
});

it('ID 失效、ID 与其他线索矛盾、链接与公司职位分指不同岗位，一律不自动新建或改选', () => {
  const jobs = [saved, current];
  const before = structuredClone(jobs);
  const conflicts: JobMatchHint[] = [
    { jobId: 'missing', ...names }, { jobId: '', postingUrl },
    { jobId: saved.id, ...names }, { jobId: current.id, postingUrl },
    { jobId: current.id, company: 'Other' }, { jobId: current.id, position: 'Designer' },
    { jobId: saved.id, postingUrl: postingUrl + '2' }, { ...names, postingUrl },
    { ...names, postingUrl: 'file:///untrusted' },
  ];
  for (const hint of conflicts) assert.equal(matchJob(jobs, hint).kind, 'conflict', JSON.stringify(hint));
  const complete = { ...current, profile: { ...names, postingUrl } };
  assert.equal(matchJob([complete], { ...names, postingUrl: postingUrl + '2' }).kind, 'conflict');
  assert.equal(matchJob([complete], { postingUrl, company: 'Other' }).kind, 'conflict');
  assert.deepEqual(jobs, before);
});
