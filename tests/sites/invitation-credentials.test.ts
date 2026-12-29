import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fingerprintCommand, hashSecret, identifyScope, issueSecret, matchesCredential, readConnection,
} from '../../worker/invitation-credentials.ts';

test('连接绑定站点、站主和凭据代次，确认码不作连接密钥', async () => {
  const secret = issueSecret();
  const scope = readConnection(new Request('https://example.test/mcp', {
    headers: { 'X-ZakoJob-Connection': secret },
  }), 'owner', 'example-token');
  const hash = await hashSecret('connection', secret);
  assert.ok(await matchesCredential(scope.credential, hash));
  assert.ok(!await matchesCredential(issueSecret(), hash));
  assert.ok(!await matchesCredential(scope.credential, await hashSecret('confirmation', secret)));
  const expected = await identifyScope(scope);
  for (const change of [{ origin: 'https://other.test' }, { ownerUserId: 'second' }, { agentToken: 'rotated' }]) {
    assert.notEqual(await identifyScope({ ...scope, ...change }), expected);
  }
});

test('每次确认精确绑定命令、内容、目标、版本和身份，与 JSON 键顺序无关', async () => {
  const args = { jobId: 'a', nodeId: 'b', invitation: { eventId: 'event', message: { text: '示例' } }, expectedVersion: 1 };
  const sign = (value: unknown) => fingerprintCommand('binding', 2, 'record_progress', value);
  const expected = await sign(args);
  assert.equal(await sign(Object.fromEntries(Object.entries(args).reverse())), expected);
  for (const change of [{ jobId: 'c' }, { nodeId: 'd' }, { expectedVersion: 2 },
    { invitation: { ...args.invitation, message: { text: '另一封' } } }]) {
    assert.notEqual(await sign({ ...args, ...change }), expected);
  }
  assert.notEqual(await fingerprintCommand('other', 2, 'record_progress', args), expected);
  assert.notEqual(await fingerprintCommand('binding', 3, 'record_progress', args), expected);
  assert.notEqual(await fingerprintCommand('binding', 2, 'reschedule_step', args), expected);
});
