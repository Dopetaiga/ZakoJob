/** 凭据只经宿主头传入。绑定与逐次确认分别签发，数据库仅保留摘要。 */
const CONNECTION = 'X-ZakoJob-Connection';
const CONFIRMATION = 'X-ZakoJob-Confirmation';

export function readConnection(request: Request, ownerUserId: string, agentToken?: string) {
  return {
    origin: new URL(request.url).origin,
    ownerUserId,
    agentToken: agentToken?.trim() ?? '',
    credential: request.headers.get(CONNECTION),
    confirmation: request.headers.get(CONFIRMATION),
  };
}

export type Connection = ReturnType<typeof readConnection>;

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function issueSecret() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

// JSON 请求的键顺序不影响确认。标识、内容、原值、目标和版本均在摘要内。
async function digest(value: unknown) {
  const json = JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return hex(new Uint8Array(hash));
}

export function identifyScope({ origin, ownerUserId, agentToken }: Connection) {
  return digest(['scope', origin, ownerUserId, agentToken]);
}

export function hashSecret(purpose: 'connection' | 'confirmation', secret: string) {
  return digest([purpose, secret]);
}

export async function matchesCredential(secret: string | null, expected: string | null) {
  if (!secret || !expected || !/^[0-9a-f]{64}$/.test(secret)) return false;
  const actual = await hashSecret('connection', secret);
  let difference = actual.length ^ expected.length;
  for (let index = 0; index < actual.length; index++) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

export function fingerprintCommand(bindingId: string, version: number, name: string, args: unknown) {
  return digest(['command', bindingId, version, name, args]);
}
