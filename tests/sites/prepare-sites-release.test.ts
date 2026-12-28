import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  SYNC_DIRECTORIES,
  SYNC_FILES,
  parseCliArgs,
  prepareSitesRelease,
  isSchemaSensitivePath,
} from '../../scripts/prepare-sites-release.mjs';

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('../../', import.meta.url)),
);
const PREPARE_SCRIPT_PATH = path.join(
  REPO_ROOT,
  'scripts',
  'prepare-sites-release.mjs',
);

const tempRoots: string[] = [];

async function makeTempPair(): Promise<{
  rootDir: string;
  sourceDir: string;
  targetDir: string;
}> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'zakojob-sites-sync-'));
  tempRoots.push(rootDir);
  const sourceDir = path.join(rootDir, 'source');
  const targetDir = path.join(rootDir, 'target');
  await mkdir(sourceDir, { recursive: true });
  await mkdir(targetDir, { recursive: true });
  return { rootDir, sourceDir, targetDir };
}

async function writeTree(
  baseDir: string,
  files: Record<string, string | Buffer>,
): Promise<void> {
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = path.join(baseDir, relPath);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, content);
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function baseFixtureFiles(): Record<string, string> {
  return {
    'index.html': '<!doctype html><html><body>main</body></html>\n',
    'package.json': JSON.stringify({ name: 'zakojob-fixture', private: true }, null, 2) + '\n',
    'docs/design/tokens.css': ':root { --zj-bg: #FFFEFA; }\n',
    'src/ui/app.ts': 'export const appVersion = 1;\n',
    'src/data/contract.ts': 'export interface JobContract { id: string; }\n',
    'src/data/backup.ts': 'export function encodeBackup() { return "{}"; }\n',
    'src/domain/types.ts': 'export type JobId = string;\n',
    'drizzle/0000_init.sql': 'CREATE TABLE jobs (id TEXT PRIMARY KEY);\n',
    'worker/index.ts': 'export default { fetch() { return new Response("ok"); } };\n',
    'public/manifest.webmanifest': '{"name":"ZakoJob"}\n',
    'scripts/build-sites.mjs': 'console.log("build");\n',
  };
}

function validHostingJson(projectId = 'site-project-secret-123'): string {
  return JSON.stringify(
    {
      project_id: projectId,
      d1: 'DB',
      r2: null,
    },
    null,
    2,
  );
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('prepareSitesRelease', () => {
  it('纯前端与样式改动返回 schemaChanged: false / backupRequired: false，且完整保留 .openai/hosting.json', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    const base = baseFixtureFiles();
    await writeTree(targetDir, {
      ...base,
      '.openai/hosting.json': validHostingJson('secret-proj-id-abc'),
      '.git/HEAD': 'ref: refs/heads/main\n',
      'node_modules/misans/index.css': '/* font */\n',
      'custom-note.txt': 'keep-me\n',
    });
    await writeTree(sourceDir, {
      ...base,
      'src/ui/app.ts': 'export const appVersion = 2;\n',
      'docs/design/tokens.css': ':root { --zj-bg: #FAF9F5; }\n',
    });

    const result = await prepareSitesRelease({
      sourceDir,
      targetDir,
      skipBuild: true,
    });

    assert.equal(result.schemaChanged, false);
    assert.equal(result.backupRequired, false);
    assert.deepEqual(result.schemaChangedFiles, []);
    assert.deepEqual(result.changedFiles, [
      'docs/design/tokens.css',
      'src/ui/app.ts',
    ]);
    assert.equal(result.hosting.configured, true);
    assert.equal(result.hosting.d1Configured, true);
    assert.equal(JSON.stringify(result).includes('secret-proj-id-abc'), false);

    assert.equal(
      await readFile(path.join(targetDir, 'src/ui/app.ts'), 'utf8'),
      'export const appVersion = 2;\n',
    );
    assert.equal(
      await readFile(path.join(targetDir, 'docs/design/tokens.css'), 'utf8'),
      ':root { --zj-bg: #FAF9F5; }\n',
    );
    assert.equal(
      await readFile(path.join(targetDir, '.openai/hosting.json'), 'utf8'),
      validHostingJson('secret-proj-id-abc'),
    );
    assert.equal(
      await readFile(path.join(targetDir, '.git/HEAD'), 'utf8'),
      'ref: refs/heads/main\n',
    );
    assert.equal(
      await readFile(path.join(targetDir, 'node_modules/misans/index.css'), 'utf8'),
      '/* font */\n',
    );
    assert.equal(
      await readFile(path.join(targetDir, 'custom-note.txt'), 'utf8'),
      'keep-me\n',
    );
  });

  it('drizzle/、worker/、src/data/contract.ts 等敏感路径变更判定 backupRequired: true', async () => {
    const cases: Array<{
      label: string;
      mutateSource: (files: Record<string, string>) => void;
      expectedSensitive: string[];
    }> = [
      {
        label: 'drizzle 新增迁移',
        mutateSource: (files) => {
          files['drizzle/0002_new.sql'] = 'ALTER TABLE jobs ADD COLUMN note TEXT;\n';
        },
        expectedSensitive: ['drizzle/0002_new.sql'],
      },
      {
        label: 'worker 修改逻辑',
        mutateSource: (files) => {
          files['worker/index.ts'] = 'export default { fetch() { return new Response("v2"); } };\n';
        },
        expectedSensitive: ['worker/index.ts'],
      },
      {
        label: 'src/data/contract.ts 修改契约',
        mutateSource: (files) => {
          files['src/data/contract.ts'] = 'export interface JobContract { id: string; v: number; }\n';
        },
        expectedSensitive: ['src/data/contract.ts'],
      },
      {
        label: 'src/data/backup.ts 修改备份格式',
        mutateSource: (files) => {
          files['src/data/backup.ts'] = 'export function encodeBackup() { return "{\\"v\\":2}"; }\n';
        },
        expectedSensitive: ['src/data/backup.ts'],
      },
      {
        label: 'src/domain/ 删除文件',
        mutateSource: (files) => {
          delete files['src/domain/types.ts'];
        },
        expectedSensitive: ['src/domain/types.ts'],
      },
    ];

    for (const testCase of cases) {
      const { sourceDir, targetDir } = await makeTempPair();
      const targetFiles = baseFixtureFiles();
      const sourceFiles = baseFixtureFiles();
      testCase.mutateSource(sourceFiles);
      sourceFiles['src/ui/app.ts'] = 'export const appVersion = 99;\n';

      await writeTree(targetDir, {
        ...targetFiles,
        '.openai/hosting.json': validHostingJson(),
      });
      await writeTree(sourceDir, sourceFiles);

      const result = await prepareSitesRelease({
        sourceDir,
        targetDir,
        skipBuild: true,
      });

      assert.equal(result.schemaChanged, true, testCase.label);
      assert.equal(result.backupRequired, true, testCase.label);
      assert.deepEqual(
        result.schemaChangedFiles,
        testCase.expectedSensitive,
        testCase.label,
      );
    }
  });

  it('忽略纯 CRLF 与 LF 换行符差异，不误报变更或备份需求', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    const lfFiles = baseFixtureFiles();
    const crlfFiles: Record<string, string> = {};
    for (const [key, value] of Object.entries(lfFiles)) {
      crlfFiles[key] = value.replace(/\n/g, '\r\n');
    }

    await writeTree(targetDir, {
      ...lfFiles,
      '.openai/hosting.json': validHostingJson(),
    });
    await writeTree(sourceDir, crlfFiles);

    const result = await prepareSitesRelease({
      sourceDir,
      targetDir,
      skipBuild: true,
    });

    assert.equal(result.schemaChanged, false);
    assert.equal(result.backupRequired, false);
    assert.deepEqual(result.changedFiles, []);
    assert.deepEqual(result.schemaChangedFiles, []);
  });

  it('二进制资源（如 PNG）字节差异仍可正常同步，不因 CRLF 逻辑跳过', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    const base = baseFixtureFiles();
    await writeTree(targetDir, {
      ...base,
      '.openai/hosting.json': validHostingJson(),
      'public/icons/job-32.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]),
    });
    await writeTree(sourceDir, {
      ...base,
      'public/icons/job-32.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0a]),
    });

    const result = await prepareSitesRelease({
      sourceDir,
      targetDir,
      skipBuild: true,
    });

    assert.equal(result.schemaChanged, false);
    assert.deepEqual(result.updatedFiles, ['public/icons/job-32.png']);
  });

  it('缺少 .openai/hosting.json 或 project_id 时未带 --init 报错拒绝；带 --init 允许初始化且不覆盖现有配置', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    await writeTree(sourceDir, baseFixtureFiles());

    await assert.rejects(
      () => prepareSitesRelease({ sourceDir, targetDir, skipBuild: true }),
      /\.openai\/hosting\.json/,
    );

    const emptyProjectHosting = JSON.stringify({ project_id: '', d1: 'DB', r2: null });
    await writeTree(targetDir, {
      '.openai/hosting.json': emptyProjectHosting,
    });

    await assert.rejects(
      () => prepareSitesRelease({ sourceDir, targetDir, skipBuild: true }),
      /project_id/,
    );
    assert.equal(
      await readFile(path.join(targetDir, '.openai/hosting.json'), 'utf8'),
      emptyProjectHosting,
    );

    const initResult = await prepareSitesRelease({
      sourceDir,
      targetDir,
      init: true,
      skipBuild: true,
    });
    assert.equal(initResult.init, true);
    assert.equal(initResult.hosting.configured, false);
    assert.equal(
      await readFile(path.join(targetDir, '.openai/hosting.json'), 'utf8'),
      emptyProjectHosting,
    );
    assert.equal(
      await exists(path.join(targetDir, 'src/ui/app.ts')),
      true,
    );
  });

  it('dry-run 模式只输出变更与备份判定，不写盘、不删旧文件', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    const targetFiles = {
      ...baseFixtureFiles(),
      '.openai/hosting.json': validHostingJson(),
      'src/ui/obsolete.ts': 'export const stale = true;\n',
    };
    const sourceFiles = {
      ...baseFixtureFiles(),
      'src/ui/app.ts': 'export const appVersion = 42;\n',
      'src/ui/new-panel.ts': 'export const panel = true;\n',
    };

    await writeTree(targetDir, targetFiles);
    await writeTree(sourceDir, sourceFiles);

    const result = await prepareSitesRelease({
      sourceDir,
      targetDir,
      dryRun: true,
    });

    assert.equal(result.dryRun, true);
    assert.equal(result.buildVerified, false);
    assert.deepEqual(result.addedFiles, ['src/ui/new-panel.ts']);
    assert.deepEqual(result.updatedFiles, ['src/ui/app.ts']);
    assert.deepEqual(result.deletedFiles, ['src/ui/obsolete.ts']);
    assert.equal(result.schemaChanged, false);
    assert.equal(result.backupRequired, false);

    assert.equal(
      await readFile(path.join(targetDir, 'src/ui/app.ts'), 'utf8'),
      'export const appVersion = 1;\n',
    );
    assert.equal(
      await exists(path.join(targetDir, 'src/ui/new-panel.ts')),
      false,
    );
    assert.equal(
      await readFile(path.join(targetDir, 'src/ui/obsolete.ts'), 'utf8'),
      'export const stale = true;\n',
    );
  });

  it('同步时清理白名单目录中已删除的旧源码文件与空子目录', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    await writeTree(targetDir, {
      ...baseFixtureFiles(),
      '.openai/hosting.json': validHostingJson(),
      'src/ui/legacy/old-card.ts': 'export const old = 1;\n',
      'worker/obsolete.ts': 'export const unused = 1;\n',
    });
    await writeTree(sourceDir, baseFixtureFiles());

    const result = await prepareSitesRelease({
      sourceDir,
      targetDir,
      skipBuild: true,
    });

    assert.deepEqual(result.deletedFiles, [
      'src/ui/legacy/old-card.ts',
      'worker/obsolete.ts',
    ]);
    assert.equal(result.schemaChanged, true);
    assert.equal(result.backupRequired, true);
    assert.deepEqual(result.schemaChangedFiles, ['worker/obsolete.ts']);
    assert.equal(
      await exists(path.join(targetDir, 'src/ui/legacy/old-card.ts')),
      false,
    );
    assert.equal(
      await exists(path.join(targetDir, 'src/ui/legacy')),
      false,
    );
    assert.equal(
      await exists(path.join(targetDir, 'worker/obsolete.ts')),
      false,
    );
  });

  it('非跳过构建时执行 build:sites 并核验 dist/client/index.html 与 dist/server/index.js', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    const buildPackageJson =
      JSON.stringify(
        {
          name: 'build-ok',
          private: true,
          scripts: {
            'build:sites':
              'node -e "const fs=require(\'fs\');fs.mkdirSync(\'dist/client\',{recursive:true});fs.mkdirSync(\'dist/server\',{recursive:true});fs.writeFileSync(\'dist/client/index.html\',\'<html></html>\');fs.writeFileSync(\'dist/server/index.js\',\'export default {};\');"',
          },
        },
        null,
        2,
      ) + '\n';

    await writeTree(sourceDir, {
      ...baseFixtureFiles(),
      'package.json': buildPackageJson,
    });
    await writeTree(targetDir, {
      ...baseFixtureFiles(),
      '.openai/hosting.json': validHostingJson(),
      'node_modules/.keep': '',
    });

    const okResult = await prepareSitesRelease({
      sourceDir,
      targetDir,
      quiet: true,
    });
    assert.equal(okResult.buildVerified, true);

    const brokenBuildPackageJson =
      JSON.stringify(
        {
          name: 'build-missing-server',
          private: true,
          scripts: {
            'build:sites':
              'node -e "const fs=require(\'fs\');fs.rmSync(\'dist\',{recursive:true,force:true});fs.mkdirSync(\'dist/client\',{recursive:true});fs.writeFileSync(\'dist/client/index.html\',\'<html></html>\');"',
          },
        },
        null,
        2,
      ) + '\n';

    await writeTree(sourceDir, {
      ...baseFixtureFiles(),
      'package.json': brokenBuildPackageJson,
    });

    await assert.rejects(
      () => prepareSitesRelease({ sourceDir, targetDir, quiet: true }),
      /dist\/server\/index\.js/,
    );
  });

  it('CLI 入口支持 --dry-run --json 与 PowerShell npm_config_* 环境变量兜底', async () => {
    const parsed = parseCliArgs([], {
      npm_config_dry_run: 'true',
      npm_config_json: 'true',
    });
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.json, true);

    const { targetDir } = await makeTempPair();
    await prepareSitesRelease({
      targetDir,
      init: true,
      skipBuild: true,
    });
    await writeTree(targetDir, {
      '.openai/hosting.json': validHostingJson('secret-cli-id'),
    });

    const { stdout } = await execFileAsync(
      process.execPath,
      [PREPARE_SCRIPT_PATH, '--target', targetDir, '--dry-run', '--json'],
      { cwd: REPO_ROOT },
    );
    const json = JSON.parse(stdout);
    assert.equal(json.dryRun, true);
    assert.equal(json.schemaChanged, false);
    assert.equal(json.backupRequired, false);
    assert.deepEqual(json.changedFiles, []);
    assert.equal(stdout.includes('secret-cli-id'), false);
  });

  it('新建的 Agent Worker、setup.html 与 UI 源码由现有白名单同步，Worker 仍触发备份提示', async () => {
    assert.ok(SYNC_DIRECTORIES.includes('worker'));
    assert.ok(SYNC_DIRECTORIES.includes('src'));
    assert.ok(SYNC_FILES.includes('setup.html'));
    assert.equal(isSchemaSensitivePath('worker/routes.ts'), true);
    assert.equal(isSchemaSensitivePath('src/ui/prefill.ts'), false);
    assert.equal(isSchemaSensitivePath('setup.html'), false);
    assert.equal(isSchemaSensitivePath('src/setup/main.ts'), false);
    assert.equal(isSchemaSensitivePath('src/setup/setup-page.ts'), false);
    assert.equal(isSchemaSensitivePath('docs/agent-mail-sync.md'), false);
    assert.equal(await exists(path.join(REPO_ROOT, 'worker/routes.ts')), true);
    assert.equal(await exists(path.join(REPO_ROOT, 'src/ui/prefill.ts')), true);
    assert.equal(await exists(path.join(REPO_ROOT, 'setup.html')), true);
    assert.equal(await exists(path.join(REPO_ROOT, 'src/setup/main.ts')), true);
    assert.equal(await exists(path.join(REPO_ROOT, 'src/setup/setup-page.ts')), true);
    assert.equal(await exists(path.join(REPO_ROOT, 'src/setup/setup.css')), true);
  });

  it('setup.html 与 src/setup/ 改动判定免手工备份且同步保留 hosting.json', async () => {
    const { sourceDir, targetDir } = await makeTempPair();
    const base = {
      ...baseFixtureFiles(),
      'setup.html': '<!doctype html><html><body>setup v1</body></html>\n',
      'src/setup/setup-page.ts': 'export const setupVersion = 1;\n',
    };
    await writeTree(targetDir, {
      ...base,
      '.openai/hosting.json': validHostingJson('secret-setup-sync-id'),
    });
    await writeTree(sourceDir, {
      ...base,
      'setup.html': '<!doctype html><html><body>setup v2</body></html>\n',
      'src/setup/setup-page.ts': 'export const setupVersion = 2;\n',
    });

    const result = await prepareSitesRelease({
      sourceDir,
      targetDir,
      skipBuild: true,
    });

    assert.equal(result.schemaChanged, false);
    assert.equal(result.backupRequired, false);
    assert.deepEqual(result.updatedFiles, ['setup.html', 'src/setup/setup-page.ts']);
    assert.equal(
      await readFile(path.join(targetDir, '.openai/hosting.json'), 'utf8'),
      validHostingJson('secret-setup-sync-id'),
    );
  });

  it('主仓库白名单目录与关键构建输入文件均真实存在', async () => {
    for (const relDir of SYNC_DIRECTORIES) {
      assert.equal(await exists(path.join(REPO_ROOT, relDir)), true, relDir);
    }
    for (const relFile of SYNC_FILES) {
      assert.equal(await exists(path.join(REPO_ROOT, relFile)), true, relFile);
    }
  });
});
