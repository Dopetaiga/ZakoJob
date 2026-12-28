import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SYNC_DIRECTORIES = [
  'src',
  'public',
  'drizzle',
  'worker',
  'scripts',
];

export const SYNC_FILES = [
  'docs/design/tokens.css',
  'index.html',
  'setup.html',
  'demo.html',
  'schedule-demo.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'drizzle.config.ts',
  'LICENSE',
  '.gitignore',
];

export const PROTECTED_TOP_LEVEL_PATHS = [
  '.openai',
  '.git',
  'node_modules',
  'dist',
];

export const SCHEMA_SENSITIVE_PREFIXES = [
  'drizzle/',
  'worker/',
  'src/domain/',
  'src/data/backup/',
];

export const SCHEMA_SENSITIVE_FILES = [
  'src/data/contract.ts',
  'src/data/backup.ts',
];

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.pdf',
  '.zip',
  '.gz',
  '.wasm',
  '.bin',
]);

const DEFAULT_SOURCE_DIR = path.resolve(
  fileURLToPath(new URL('../', import.meta.url)),
);

const DEFAULT_RELATIVE_TARGET = path.join('.sites-local', 'zako-job-release');

function toPosixPath(relPath) {
  return relPath.split(path.sep).join('/');
}

export function isProtectedPath(relPath) {
  const normalized = toPosixPath(relPath).replace(/^\/+/, '');
  const firstSegment = normalized.split('/')[0];
  return PROTECTED_TOP_LEVEL_PATHS.includes(firstSegment);
}

function assertNotProtected(relPath) {
  if (isProtectedPath(relPath)) {
    throw new Error(`拒绝修改受保护路径: ${relPath}`);
  }
}

export function isSchemaSensitivePath(relPath) {
  const normalized = toPosixPath(relPath).replace(/^\/+/, '');
  if (SCHEMA_SENSITIVE_FILES.includes(normalized)) {
    return true;
  }
  return SCHEMA_SENSITIVE_PREFIXES.some((prefix) =>
    normalized.startsWith(prefix),
  );
}

function isBinaryBuffer(relPath, buf) {
  const ext = path.extname(relPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    return true;
  }
  return buf.includes(0x00);
}

function normalizeLfBuffer(buf) {
  if (!buf.includes(0x0d)) {
    return buf;
  }
  const out = Buffer.allocUnsafe(buf.length);
  let writeIndex = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0x0d && i + 1 < buf.length && buf[i + 1] === 0x0a) {
      continue;
    }
    out[writeIndex] = buf[i];
    writeIndex += 1;
  }
  return out.subarray(0, writeIndex);
}

export function filesDifferIgnoreCrlf(relPath, srcBuf, dstBuf) {
  if (srcBuf.equals(dstBuf)) {
    return false;
  }
  if (isBinaryBuffer(relPath, srcBuf) || isBinaryBuffer(relPath, dstBuf)) {
    return true;
  }
  return !normalizeLfBuffer(srcBuf).equals(normalizeLfBuffer(dstBuf));
}

async function pathExists(targetPath) {
  try {
    await stat(targetPath);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function isDirectory(targetPath) {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function walkDirectoryFiles(rootDir, relDir, outMap) {
  const fullDir = path.join(rootDir, relDir);
  if (!(await isDirectory(fullDir))) {
    return;
  }
  const entries = await readdir(fullDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const relChild = toPosixPath(path.join(relDir, entry.name));
    if (isProtectedPath(relChild)) {
      continue;
    }
    const fullChild = path.join(rootDir, relChild);
    if (entry.isDirectory()) {
      await walkDirectoryFiles(rootDir, relChild, outMap);
    } else if (entry.isFile()) {
      outMap.set(relChild, fullChild);
    }
  }
}

async function collectWhitelistedFiles(rootDir) {
  const files = new Map();
  for (const dir of SYNC_DIRECTORIES) {
    await walkDirectoryFiles(rootDir, dir, files);
  }
  for (const relFile of SYNC_FILES) {
    assertNotProtected(relFile);
    const fullFile = path.join(rootDir, relFile);
    try {
      const info = await stat(fullFile);
      if (info.isFile()) {
        files.set(toPosixPath(relFile), fullFile);
      }
    } catch (error) {
      if (!error || error.code !== 'ENOENT') {
        throw error;
      }
    }
  }
  return files;
}

async function pruneEmptySubdirs(rootDir, relDir) {
  const fullDir = path.join(rootDir, relDir);
  if (!(await isDirectory(fullDir))) {
    return false;
  }
  const entries = await readdir(fullDir, { withFileTypes: true });
  let remaining = 0;
  for (const entry of entries) {
    const relChild = toPosixPath(path.join(relDir, entry.name));
    if (entry.isDirectory()) {
      const removed = await pruneEmptySubdirs(rootDir, relChild);
      if (!removed) {
        remaining += 1;
      }
    } else {
      remaining += 1;
    }
  }
  if (remaining === 0 && relDir.includes('/')) {
    await rm(fullDir, { recursive: true, force: true });
    return true;
  }
  return false;
}

/**
 * 校验目标部署副本的 .openai/hosting.json，绝不返回或回显敏感 project_id。
 */
async function inspectHostingConfig(targetDir, { init }) {
  const hostingPath = path.join(targetDir, '.openai', 'hosting.json');
  const exists = await pathExists(hostingPath);

  if (!exists) {
    if (!init) {
      throw new Error(
        '目标部署副本缺少 .openai/hosting.json；如为首次建站初始化，请传入 --init。',
      );
    }
    return {
      exists: false,
      configured: false,
      d1Configured: false,
    };
  }

  let parsed;
  try {
    const raw = await readFile(hostingPath, 'utf8');
    parsed = JSON.parse(raw);
  } catch {
    if (!init) {
      throw new Error('目标部署副本的 .openai/hosting.json 不是有效的 JSON 文件。');
    }
    return {
      exists: true,
      configured: false,
      d1Configured: false,
    };
  }

  const isObject =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  if (!isObject) {
    if (!init) {
      throw new Error('目标部署副本的 .openai/hosting.json 必须是 JSON 对象。');
    }
    return {
      exists: true,
      configured: false,
      d1Configured: false,
    };
  }

  const hasProjectId =
    typeof parsed.project_id === 'string' && parsed.project_id.trim().length > 0;
  const d1Configured = parsed.d1 === 'DB';

  if (!init) {
    if (!hasProjectId) {
      throw new Error(
        '目标部署副本的 .openai/hosting.json 缺少有效的 project_id；如为首次建站初始化，请传入 --init。',
      );
    }
    if (!d1Configured) {
      throw new Error(
        '目标部署副本的 .openai/hosting.json 必须配置 "d1": "DB"。',
      );
    }
  }

  return {
    exists: true,
    configured: hasProjectId && d1Configured,
    d1Configured,
  };
}

function isSameOrParentPath(parentPath, childPath) {
  const rel = path.relative(parentPath, childPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function runSitesBuild(targetDir, { quiet }) {
  return new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', 'build:sites'], {
      cwd: targetDir,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (chunk) => {
      output += chunk.toString();
      if (!quiet) {
        process.stdout.write(chunk);
      }
    });
    child.stderr?.on('data', (chunk) => {
      output += chunk.toString();
      if (!quiet) {
        process.stderr.write(chunk);
      }
    });
    child.on('error', (error) => {
      reject(new Error(`执行 npm run build:sites 失败: ${error.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const tail = output.trim();
      reject(
        new Error(
          tail
            ? `目标部署副本执行 npm run build:sites 失败（退出码 ${code}）：\n${tail}`
            : `目标部署副本执行 npm run build:sites 失败（退出码 ${code}）。`,
        ),
      );
    });
  });
}

export async function verifySitesBuildArtifacts(targetDir) {
  const clientDir = path.join(targetDir, 'dist', 'client');
  const clientIndex = path.join(clientDir, 'index.html');
  const serverEntry = path.join(targetDir, 'dist', 'server', 'index.js');

  if (!(await isDirectory(clientDir))) {
    throw new Error('构建产物校验失败：缺少 dist/client/ 目录。');
  }
  const clientEntries = await readdir(clientDir);
  if (clientEntries.length === 0) {
    throw new Error('构建产物校验失败：dist/client/ 目录为空。');
  }

  let indexStat;
  try {
    indexStat = await stat(clientIndex);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error('构建产物校验失败：缺少 dist/client/index.html。');
    }
    throw error;
  }
  if (!indexStat.isFile() || indexStat.size === 0) {
    throw new Error('构建产物校验失败：dist/client/index.html 不存在或为空。');
  }

  let serverStat;
  try {
    serverStat = await stat(serverEntry);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error('构建产物校验失败：缺少 dist/server/index.js。');
    }
    throw error;
  }
  if (!serverStat.isFile() || serverStat.size === 0) {
    throw new Error('构建产物校验失败：dist/server/index.js 不存在或为空。');
  }
}

export async function prepareSitesRelease(options = {}) {
  const sourceDir = path.resolve(options.sourceDir ?? DEFAULT_SOURCE_DIR);
  const rawTarget =
    options.targetDir ??
    process.env.SITES_DEPLOY_DIR ??
    path.join(sourceDir, DEFAULT_RELATIVE_TARGET);
  const targetDir = path.resolve(rawTarget);
  const init = Boolean(options.init);
  const dryRun = Boolean(options.dryRun);
  const skipBuild = Boolean(options.skipBuild);
  const quiet = Boolean(options.quiet);

  if (sourceDir === targetDir) {
    throw new Error('目标部署副本目录不能与主仓库根目录相同。');
  }
  if (isSameOrParentPath(targetDir, sourceDir)) {
    throw new Error('主仓库根目录不能位于目标部署副本目录内部。');
  }

  const hosting = await inspectHostingConfig(targetDir, { init });

  const sourceFiles = await collectWhitelistedFiles(sourceDir);
  const targetFiles = await collectWhitelistedFiles(targetDir);

  const addedFiles = [];
  const updatedFiles = [];
  const deletedFiles = [];
  const fileBuffers = new Map();

  for (const [relPath, srcFullPath] of sourceFiles) {
    assertNotProtected(relPath);
    const srcBuf = await readFile(srcFullPath);
    const dstFullPath = targetFiles.get(relPath);
    if (!dstFullPath) {
      addedFiles.push(relPath);
      fileBuffers.set(relPath, srcBuf);
      continue;
    }
    const dstBuf = await readFile(dstFullPath);
    if (filesDifferIgnoreCrlf(relPath, srcBuf, dstBuf)) {
      updatedFiles.push(relPath);
      fileBuffers.set(relPath, srcBuf);
    }
  }

  for (const relPath of targetFiles.keys()) {
    assertNotProtected(relPath);
    if (!sourceFiles.has(relPath)) {
      deletedFiles.push(relPath);
    }
  }

  addedFiles.sort();
  updatedFiles.sort();
  deletedFiles.sort();

  const changedFiles = [...addedFiles, ...updatedFiles, ...deletedFiles].sort();
  const schemaChangedFiles = changedFiles.filter(isSchemaSensitivePath);
  const schemaChanged = schemaChangedFiles.length > 0;
  const backupRequired = schemaChanged;
  const backupAdvice = backupRequired
    ? '检测到存储或迁移敏感文件变更，请先登录线上私有站点导出 JSON 备份后再推送发布。'
    : '本次未涉及存储结构或 Worker 迁移变更，可跳过手工登录导出 JSON 备份；发布后刷新页面核对 D1 岗位记录即可。';

  if (!dryRun) {
    await mkdir(targetDir, { recursive: true });

    for (const relPath of [...addedFiles, ...updatedFiles]) {
      assertNotProtected(relPath);
      const dstPath = path.join(targetDir, relPath);
      if (await isDirectory(dstPath)) {
        await rm(dstPath, { recursive: true, force: true });
      }
      await mkdir(path.dirname(dstPath), { recursive: true });
      await writeFile(dstPath, fileBuffers.get(relPath));
    }

    for (const relPath of deletedFiles) {
      assertNotProtected(relPath);
      const dstPath = path.join(targetDir, relPath);
      await rm(dstPath, { recursive: true, force: true });
    }

    for (const dir of SYNC_DIRECTORIES) {
      await pruneEmptySubdirs(targetDir, dir);
    }
  }

  let buildVerified = false;
  if (!dryRun && !skipBuild) {
    const nodeModulesDir = path.join(targetDir, 'node_modules');
    if (!(await isDirectory(nodeModulesDir))) {
      throw new Error(
        `目标部署副本缺少 node_modules，请在 ${targetDir} 先运行 npm ci 后再执行构建。`,
      );
    }
    await runSitesBuild(targetDir, { quiet });
    await verifySitesBuildArtifacts(targetDir);
    buildVerified = true;
  }

  return {
    sourceDir,
    targetDir,
    dryRun,
    init,
    skipBuild,
    hosting,
    addedFiles,
    updatedFiles,
    deletedFiles,
    changedFiles,
    schemaChanged,
    backupRequired,
    schemaChangedFiles,
    buildVerified,
    backupAdvice,
  };
}

export function parseCliArgs(argv, env = {}) {
  const opts = {
    targetDir: undefined,
    init: false,
    dryRun: env.npm_config_dry_run === 'true',
    skipBuild: false,
    json: env.npm_config_json === 'true',
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--init') {
      opts.init = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--skip-build') {
      opts.skipBuild = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--target') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('参数 --target 需要指定目标目录路径。');
      }
      opts.targetDir = next;
      i += 1;
    } else if (arg.startsWith('--target=')) {
      const value = arg.slice('--target='.length);
      if (!value) {
        throw new Error('参数 --target= 不能为空。');
      }
      opts.targetDir = value;
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  return opts;
}

function printHelp() {
  console.log(`用法: npm run sites:sync -- [选项]

选项:
  --target <dir>   目标部署副本目录（默认 .sites-local/zako-job-release 或环境变量 SITES_DEPLOY_DIR）
  --init           首次建站初始化模式，允许尚未创建副本或未填入 project_id
  --dry-run        只读预检，输出待同步文件与备份判定，不写入磁盘也不执行构建
  --skip-build     同步源码后跳过 npm run build:sites
  --json           以纯 JSON 格式输出结构化结果
  -h, --help       显示本帮助信息`);
}

function formatHumanSummary(result) {
  const modeLabel = result.dryRun ? '只读预检 (--dry-run)' : '已同步到部署副本';
  const hostingLabel = result.hosting.configured
    ? '已配置 (d1: DB)'
    : result.hosting.exists
      ? '已保留现有配置文件（待补全 project_id / d1）'
      : '尚未创建（--init 模式跳过）';

  const lines = [
    `[sites:sync] ${modeLabel}`,
    `目标目录: ${result.targetDir}`,
    `托管配置: ${hostingLabel}`,
    `文件变更: 新增 ${result.addedFiles.length}、更新 ${result.updatedFiles.length}、删除 ${result.deletedFiles.length}（共 ${result.changedFiles.length} 项）`,
  ];

  if (result.changedFiles.length > 0) {
    lines.push('变更明细:');
    for (const file of result.addedFiles) {
      lines.push(`  + ${file}`);
    }
    for (const file of result.updatedFiles) {
      lines.push(`  ~ ${file}`);
    }
    for (const file of result.deletedFiles) {
      lines.push(`  - ${file}`);
    }
  }

  lines.push(
    `存储/迁移变更 (schemaChanged): ${result.schemaChanged ? '是' : '否'}`,
  );
  lines.push(
    `需要手工备份 (backupRequired): ${result.backupRequired ? '是' : '否'}`,
  );
  if (result.schemaChangedFiles.length > 0) {
    lines.push('敏感路径命中:');
    for (const file of result.schemaChangedFiles) {
      lines.push(`  ! ${file}`);
    }
  }
  lines.push(`备份建议: ${result.backupAdvice}`);
  lines.push(
    `构建核验: ${
      result.buildVerified
        ? '通过（dist/client/index.html 与 dist/server/index.js 均存在且非空）'
        : result.dryRun
          ? '未运行（--dry-run）'
          : '已跳过（--skip-build）'
    }`,
  );

  return lines.join('\n');
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    const entryPath = realpathSync(path.resolve(process.argv[1]));
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    if (process.platform === 'win32') {
      return entryPath.toLowerCase() === selfPath.toLowerCase();
    }
    return entryPath === selfPath;
  } catch {
    return false;
  }
}

async function main() {
  try {
    const cli = parseCliArgs(process.argv.slice(2), process.env);
    if (cli.help) {
      printHelp();
      return;
    }
    const result = await prepareSitesRelease({
      targetDir: cli.targetDir,
      init: cli.init,
      dryRun: cli.dryRun,
      skipBuild: cli.skipBuild,
      quiet: cli.json,
    });
    if (cli.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatHumanSummary(result)}\n`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[sites:sync] 错误: ${message}\n`);
    process.exitCode = 1;
  }
}

if (isMainModule()) {
  await main();
}
