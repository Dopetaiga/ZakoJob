#!/usr/bin/env node
/**
 * ZakoJob v0.4 — Independent offline evaluation & scoring CLI for interview emails.
 *
 * Constraints:
 * - Node.js standard library only (zero external packages, zero network, zero shell execution).
 * - Strictly separates read-only input, independent prediction, and gold-label scoring.
 * - When running an extractor script, invokes Node directly (no shell) and pipes ONLY
 *   the read-only input JSON via stdin.
 * - Evaluation output contains ONLY aggregate statistics, closed-set error tags, and
 *   anonymous item IDs strictly mapped from the input/expected set.
 * - Errors never echo raw JSON fragments, untrusted prediction text, or extractor stderr.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SAFE_ANONYMOUS_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

class SafeEvalError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SafeEvalError';
  }
}

function safeParseJson(raw, label) {
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new SafeEvalError(`Invalid JSON in ${label}.`);
  }
}

function safeReadJsonFile(filePath, label) {
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'IO_ERROR';
    throw new SafeEvalError(`Failed to read ${label} (${code}).`);
  }
  return { raw, data: safeParseJson(raw, label) };
}

function normalizeText(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value).trim();
}

function makeAnonymousIdMap(expected, { inputIds = null, forceAnonymize = false } = {}) {
  const orderedIds = Array.isArray(inputIds)
    ? inputIds.map((id) => String(id ?? ''))
    : expected.map((row) => String(row?.id ?? ''));

  const expectedIdSet = new Set(expected.map((row) => String(row?.id ?? '')));
  if (Array.isArray(inputIds)) {
    const inputIdSet = new Set(orderedIds);
    if (inputIdSet.size !== orderedIds.length || inputIdSet.size !== expectedIdSet.size) {
      throw new SafeEvalError('Input IDs and expected IDs do not correspond 1:1.');
    }
    for (const id of expectedIdSet) {
      if (!inputIdSet.has(id)) {
        throw new SafeEvalError('Input IDs and expected IDs do not correspond 1:1.');
      }
    }
  }

  const map = new Map();
  let counter = 1;
  for (const rawId of orderedIds) {
    if (map.has(rawId)) continue;
    if (!forceAnonymize && SAFE_ANONYMOUS_ID_RE.test(rawId) && !rawId.includes('@')) {
      map.set(rawId, rawId);
    } else {
      map.set(rawId, `anon-${String(counter).padStart(3, '0')}`);
      counter += 1;
    }
  }
  return map;
}

function ratio(numerator, denominator) {
  if (denominator === 0) return null;
  return Number((numerator / denominator).toFixed(4));
}

/**
 * Run a local offline extractor JS/MJS script directly via Node (no shell),
 * piping ONLY read-only input JSON to stdin. Gold labels are never exposed.
 */
export function runExtractorProcess({ inputJson, extractorScript }) {
  if (!extractorScript || typeof extractorScript !== 'string') {
    throw new SafeEvalError('Missing required extractor script path.');
  }

  const result = spawnSync(process.execPath, [extractorScript], {
    input: inputJson,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ZAKOJOB_OFFLINE_EVAL: '1' },
  });

  if (result.error) {
    const code = 'code' in result.error && result.error.code ? String(result.error.code) : 'SPAWN_ERROR';
    throw new SafeEvalError(`Failed to run extractor (${code}).`);
  }
  if (result.status !== 0) {
    throw new SafeEvalError(`Extractor exited with non-zero status (${String(result.status)}).`);
  }

  const parsed = safeParseJson(result.stdout ?? '', 'extractor stdout');
  if (!Array.isArray(parsed)) {
    throw new SafeEvalError('Extractor stdout JSON must be an array.');
  }
  return parsed;
}

/**
 * Score independent predictions against gold labels.
 * Output strictly contains only numeric statistics, closed-set error tags, and anonymous IDs.
 * Untrusted strings from predictions are never copied into the output.
 */
export function evaluatePredictions(expected, predictions, options = {}) {
  if (!Array.isArray(expected)) throw new SafeEvalError('Expected data must be an array.');
  if (!Array.isArray(predictions)) throw new SafeEvalError('Predictions data must be an array.');

  const dataset = options.dataset ?? 'synthetic';
  const mode = options.mode ?? 'independent_prediction';
  const forceAnonymize = Boolean(options.anonymizeIds);
  const excludeIds = new Set((options.excludeIds ?? []).map((id) => String(id)));

  const fullAnonMap = makeAnonymousIdMap(expected, {
    inputIds: options.inputIds ?? null,
    forceAnonymize,
  });

  const activeExpected = expected.filter((row) => !excludeIds.has(String(row?.id ?? '')));
  const activeExpectedIds = new Set(activeExpected.map((row) => String(row?.id ?? '')));

  const predById = new Map();
  let duplicatePredictionCount = 0;
  let extraPredictionCount = 0;

  for (const pred of predictions) {
    if (!pred || typeof pred !== 'object' || Array.isArray(pred)) {
      extraPredictionCount += 1;
      continue;
    }
    const id = typeof pred.id === 'string' ? pred.id : '';
    if (!activeExpectedIds.has(id)) {
      if (!excludeIds.has(id)) extraPredictionCount += 1;
      continue;
    }
    if (predById.has(id)) {
      duplicatePredictionCount += 1;
      continue;
    }
    predById.set(id, pred);
  }

  let classificationCorrect = 0;
  const classificationMismatchIds = [];
  let decisionCorrect = 0;
  const decisionMismatchIds = [];

  let totalPropose = 0;
  let totalNonPropose = 0;
  const falsePositiveIds = [];
  const falseNegativeIds = [];

  let companyAndPositionCorrect = 0;
  const companyAndPositionMismatchIds = [];
  let dateTimeCorrect = 0;
  const dateTimeMismatchIds = [];
  let timeZoneCorrect = 0;
  const timeZoneMismatchIds = [];
  let roundCorrect = 0;
  const roundMismatchIds = [];
  let formatCorrect = 0;
  const formatMismatchIds = [];
  let entryLinkCorrect = 0;
  const entryLinkMismatchIds = [];
  let entryLinkNonNullTotal = 0;
  let entryLinkNonNullCorrect = 0;
  const entryLinkNonNullMismatchIds = [];
  let exactInterviewCorrect = 0;
  const exactInterviewMismatchIds = [];

  const byClassification = {};
  const failures = [];

  for (const gold of activeExpected) {
    const rawId = String(gold.id);
    const anonId = fullAnonMap.get(rawId);
    const pred = predById.get(rawId);
    const errors = [];

    if (!byClassification[gold.classification]) {
      byClassification[gold.classification] = {
        total: 0,
        classificationCorrect: 0,
        decisionCorrect: 0,
        failedIds: [],
      };
    }
    const bucket = byClassification[gold.classification];
    bucket.total += 1;

    if (gold.decision === 'propose') totalPropose += 1;
    else totalNonPropose += 1;

    if (!pred) {
      errors.push('missing_prediction');
      classificationMismatchIds.push(anonId);
      decisionMismatchIds.push(anonId);
      if (gold.decision === 'propose') {
        falseNegativeIds.push(anonId);
        companyAndPositionMismatchIds.push(anonId);
        dateTimeMismatchIds.push(anonId);
        timeZoneMismatchIds.push(anonId);
        roundMismatchIds.push(anonId);
        formatMismatchIds.push(anonId);
        entryLinkMismatchIds.push(anonId);
        exactInterviewMismatchIds.push(anonId);
        if (gold.interview?.entryLinkIndex !== null && gold.interview?.entryLinkIndex !== undefined) {
          entryLinkNonNullTotal += 1;
          entryLinkNonNullMismatchIds.push(anonId);
        }
      }
      bucket.failedIds.push(anonId);
      failures.push({ id: anonId, errors });
      continue;
    }

    if (pred.classification === gold.classification) {
      classificationCorrect += 1;
      bucket.classificationCorrect += 1;
    } else {
      classificationMismatchIds.push(anonId);
      errors.push('classification');
    }

    if (pred.decision === gold.decision) {
      decisionCorrect += 1;
      bucket.decisionCorrect += 1;
    } else {
      decisionMismatchIds.push(anonId);
      errors.push('decision');
    }

    if (gold.decision !== 'propose' && pred.decision === 'propose') {
      falsePositiveIds.push(anonId);
      errors.push('false_positive');
    }
    if (gold.decision === 'propose' && pred.decision !== 'propose') {
      falseNegativeIds.push(anonId);
      errors.push('false_negative');
    }

    if (gold.decision !== 'propose' && pred.interview !== null && pred.interview !== undefined) {
      errors.push('unexpected_interview');
    }

    if (gold.decision === 'propose') {
      const g = gold.interview;
      const p = pred.decision === 'propose' && pred.interview && typeof pred.interview === 'object' && !Array.isArray(pred.interview)
        ? pred.interview
        : null;

      const companyOk = p !== null && normalizeText(p.company) === normalizeText(g.company);
      const positionOk = p !== null && normalizeText(p.position) === normalizeText(g.position);
      if (companyOk && positionOk) {
        companyAndPositionCorrect += 1;
      } else {
        companyAndPositionMismatchIds.push(anonId);
        if (!companyOk) errors.push('company');
        if (!positionOk) errors.push('position');
      }

      const dateOk = p !== null && normalizeText(p.date) === normalizeText(g.date);
      const timeOk = p !== null && normalizeText(p.time) === normalizeText(g.time);
      if (dateOk && timeOk) {
        dateTimeCorrect += 1;
      } else {
        dateTimeMismatchIds.push(anonId);
        if (!dateOk) errors.push('date');
        if (!timeOk) errors.push('time');
      }

      const tzOk = p !== null && normalizeText(p.timeZone) === normalizeText(g.timeZone);
      if (tzOk) {
        timeZoneCorrect += 1;
      } else {
        timeZoneMismatchIds.push(anonId);
        errors.push('timeZone');
      }

      const roundOk = p !== null && normalizeText(p.round) === normalizeText(g.round);
      if (roundOk) {
        roundCorrect += 1;
      } else {
        roundMismatchIds.push(anonId);
        errors.push('round');
      }

      const formatOk = p !== null && normalizeText(p.format) === normalizeText(g.format);
      if (formatOk) {
        formatCorrect += 1;
      } else {
        formatMismatchIds.push(anonId);
        errors.push('format');
      }

      const predLinkIndex = p !== null && (typeof p.entryLinkIndex === 'number' || p.entryLinkIndex === null || p.entryLinkIndex === undefined)
        ? (p.entryLinkIndex ?? null)
        : Symbol('invalid');
      const linkOk = p !== null && predLinkIndex === (g.entryLinkIndex ?? null);
      if (linkOk) {
        entryLinkCorrect += 1;
      } else {
        entryLinkMismatchIds.push(anonId);
        errors.push('entryLinkIndex');
      }

      if (g.entryLinkIndex !== null && g.entryLinkIndex !== undefined) {
        entryLinkNonNullTotal += 1;
        if (linkOk) entryLinkNonNullCorrect += 1;
        else entryLinkNonNullMismatchIds.push(anonId);
      }

      if (companyOk && positionOk && dateOk && timeOk && tzOk && roundOk && formatOk && linkOk) {
        exactInterviewCorrect += 1;
      } else {
        exactInterviewMismatchIds.push(anonId);
      }
    }

    if (errors.length > 0) {
      bucket.failedIds.push(anonId);
      failures.push({ id: anonId, errors });
    }
  }

  const total = activeExpected.length;

  return {
    dataset,
    mode,
    total,
    excludedCount: excludeIds.size,
    schemaChecks: {
      duplicatePredictionCount,
      extraPredictionCount,
      missingPredictionCount: failures.filter((f) => f.errors.includes('missing_prediction')).length,
    },
    counts: {
      total,
      propose: totalPropose,
      nonPropose: totalNonPropose,
      forwardTest: byClassification.forward_test?.total ?? 0,
      duplicateDelivery: byClassification.duplicate_delivery?.total ?? 0,
    },
    metrics: {
      classification: {
        correct: classificationCorrect,
        total,
        accuracy: ratio(classificationCorrect, total),
        mismatchIds: classificationMismatchIds,
      },
      decision: {
        correct: decisionCorrect,
        total,
        accuracy: ratio(decisionCorrect, total),
        mismatchIds: decisionMismatchIds,
      },
      falsePositives: {
        count: falsePositiveIds.length,
        total: totalNonPropose,
        rate: ratio(falsePositiveIds.length, totalNonPropose),
        ids: falsePositiveIds,
      },
      falseNegatives: {
        count: falseNegativeIds.length,
        total: totalPropose,
        rate: ratio(falseNegativeIds.length, totalPropose),
        ids: falseNegativeIds,
      },
      companyAndPosition: {
        correct: companyAndPositionCorrect,
        total: totalPropose,
        accuracy: ratio(companyAndPositionCorrect, totalPropose),
        mismatchIds: companyAndPositionMismatchIds,
      },
      dateTime: {
        correct: dateTimeCorrect,
        total: totalPropose,
        accuracy: ratio(dateTimeCorrect, totalPropose),
        mismatchIds: dateTimeMismatchIds,
      },
      timeZone: {
        correct: timeZoneCorrect,
        total: totalPropose,
        accuracy: ratio(timeZoneCorrect, totalPropose),
        mismatchIds: timeZoneMismatchIds,
      },
      round: {
        correct: roundCorrect,
        total: totalPropose,
        accuracy: ratio(roundCorrect, totalPropose),
        mismatchIds: roundMismatchIds,
      },
      format: {
        correct: formatCorrect,
        total: totalPropose,
        accuracy: ratio(formatCorrect, totalPropose),
        mismatchIds: formatMismatchIds,
      },
      entryLink: {
        correct: entryLinkCorrect,
        total: totalPropose,
        accuracy: ratio(entryLinkCorrect, totalPropose),
        mismatchIds: entryLinkMismatchIds,
      },
      entryLinkNonNull: {
        correct: entryLinkNonNullCorrect,
        total: entryLinkNonNullTotal,
        accuracy: ratio(entryLinkNonNullCorrect, entryLinkNonNullTotal),
        mismatchIds: entryLinkNonNullMismatchIds,
      },
      exactInterviewMatch: {
        correct: exactInterviewCorrect,
        total: totalPropose,
        accuracy: ratio(exactInterviewCorrect, totalPropose),
        mismatchIds: exactInterviewMismatchIds,
      },
    },
    byClassification,
    failures,
  };
}

export function formatMarkdownSummary(report) {
  const m = report.metrics;
  const pct = (v) => (v === null ? 'N/A' : `${(v * 100).toFixed(1)}%`);
  const idList = (ids) => (ids.length ? ids.join(', ') : '无');
  const lines = [
    `## 离线评测汇总（${report.dataset} · ${report.mode}）`,
    '',
    `- 样本总数：${report.total}（待登记候选 ${report.counts.propose}，非候选 ${report.counts.nonPropose}；转发测试 ${report.counts.forwardTest}，重复投递 ${report.counts.duplicateDelivery}）`,
    `- 排除未计入重复子集：${report.excludedCount}`,
    '',
    '| 指标 | 正确/命中 | 分母 | 比率 | 失败匿名编号 |',
    '|---|---:|---:|---:|---|',
    `| 分类（classification） | ${m.classification.correct} | ${m.classification.total} | ${pct(m.classification.accuracy)} | ${idList(m.classification.mismatchIds)} |`,
    `| 处理决定（decision） | ${m.decision.correct} | ${m.decision.total} | ${pct(m.decision.accuracy)} | ${idList(m.decision.mismatchIds)} |`,
    `| 误登记（false positives） | ${m.falsePositives.count} | ${m.falsePositives.total} | ${pct(m.falsePositives.rate)} | ${idList(m.falsePositives.ids)} |`,
    `| 漏登记（false negatives） | ${m.falseNegatives.count} | ${m.falseNegatives.total} | ${pct(m.falseNegatives.rate)} | ${idList(m.falseNegatives.ids)} |`,
    `| 公司与职位 | ${m.companyAndPosition.correct} | ${m.companyAndPosition.total} | ${pct(m.companyAndPosition.accuracy)} | ${idList(m.companyAndPosition.mismatchIds)} |`,
    `| 日期与时刻 | ${m.dateTime.correct} | ${m.dateTime.total} | ${pct(m.dateTime.accuracy)} | ${idList(m.dateTime.mismatchIds)} |`,
    `| 来源时区 | ${m.timeZone.correct} | ${m.timeZone.total} | ${pct(m.timeZone.accuracy)} | ${idList(m.timeZone.mismatchIds)} |`,
    `| 轮次 | ${m.round.correct} | ${m.round.total} | ${pct(m.round.accuracy)} | ${idList(m.round.mismatchIds)} |`,
    `| 面试形式 | ${m.format.correct} | ${m.format.total} | ${pct(m.format.accuracy)} | ${idList(m.format.mismatchIds)} |`,
    `| 入会链接下标（全部候选） | ${m.entryLink.correct} | ${m.entryLink.total} | ${pct(m.entryLink.accuracy)} | ${idList(m.entryLink.mismatchIds)} |`,
    `| 入会链接下标（含入口场次） | ${m.entryLinkNonNull.correct} | ${m.entryLinkNonNull.total} | ${pct(m.entryLinkNonNull.accuracy)} | ${idList(m.entryLinkNonNull.mismatchIds)} |`,
    `| 面试结构化全字段一致 | ${m.exactInterviewMatch.correct} | ${m.exactInterviewMatch.total} | ${pct(m.exactInterviewMatch.accuracy)} | ${idList(m.exactInterviewMatch.mismatchIds)} |`,
  ];
  return `${lines.join('\n')}\n`;
}

function parseCliArgs(argv) {
  const opts = {
    input: null,
    expected: null,
    predictions: null,
    extractor: null,
    outPredictions: null,
    dataset: 'synthetic',
    mode: 'independent_prediction',
    format: 'json',
    anonymizeIds: false,
    excludeIds: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input') opts.input = argv[++i];
    else if (arg === '--expected') opts.expected = argv[++i];
    else if (arg === '--predictions') opts.predictions = argv[++i];
    else if (arg === '--extractor') opts.extractor = argv[++i];
    else if (arg === '--out-predictions') opts.outPredictions = argv[++i];
    else if (arg === '--dataset') opts.dataset = argv[++i];
    else if (arg === '--mode') opts.mode = argv[++i];
    else if (arg === '--format') opts.format = argv[++i];
    else if (arg === '--anonymize-ids') opts.anonymizeIds = true;
    else if (arg === '--exclude-ids') opts.excludeIds = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (arg === '--help' || arg === '-h') {
      process.stderr.write(
        [
          'Usage:',
          '  node scripts/interview-mail-eval.mjs --expected <expected.json> --predictions <predictions.json> [--input <messages.json>] [--format json|markdown]',
          '  node scripts/interview-mail-eval.mjs --input <messages.json> --expected <expected.json> --extractor <script.mjs> [--out-predictions <file>] [--format json|markdown]',
        ].join('\n') + '\n',
      );
      process.exit(0);
    } else {
      throw new SafeEvalError('Unsupported CLI option.');
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.expected) {
    throw new SafeEvalError('Missing required --expected <path>.');
  }

  const { data: expected } = safeReadJsonFile(opts.expected, 'expected file');
  let inputIds = null;
  let inputRaw = null;

  if (opts.input) {
    const loaded = safeReadJsonFile(opts.input, 'input file');
    if (!Array.isArray(loaded.data)) {
      throw new SafeEvalError('Input data must be an array.');
    }
    inputRaw = loaded.raw;
    inputIds = loaded.data.map((item) => String(item?.id ?? ''));
  }

  let predictions;
  if (opts.predictions) {
    predictions = safeReadJsonFile(opts.predictions, 'predictions file').data;
  } else if (opts.extractor) {
    if (!inputRaw) {
      throw new SafeEvalError('Missing required --input <path> when running --extractor.');
    }
    predictions = runExtractorProcess({
      inputJson: inputRaw,
      extractorScript: opts.extractor,
    });
    if (opts.outPredictions) {
      try {
        writeFileSync(opts.outPredictions, `${JSON.stringify(predictions, null, 2)}\n`, 'utf8');
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'IO_ERROR';
        throw new SafeEvalError(`Failed to write predictions output (${code}).`);
      }
    }
  } else {
    throw new SafeEvalError('Provide either --predictions <path> or --extractor <script.mjs>.');
  }

  const report = evaluatePredictions(expected, predictions, {
    dataset: opts.dataset,
    mode: opts.mode,
    anonymizeIds: opts.anonymizeIds,
    excludeIds: opts.excludeIds,
    inputIds,
  });

  if (opts.format === 'markdown') {
    process.stdout.write(formatMarkdownSummary(report));
  } else {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    const safeMessage = error instanceof SafeEvalError
      ? error.message
      : `Unexpected evaluation error (${error instanceof Error ? error.name : 'Error'}).`;
    process.stderr.write(`Eval error: ${safeMessage}\n`);
    process.exit(1);
  }
}
