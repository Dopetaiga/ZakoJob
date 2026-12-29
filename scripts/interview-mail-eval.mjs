#!/usr/bin/env node
/**
 * ZakoJob v0.4 — Independent offline evaluation & scoring CLI for interview emails.
 *
 * Constraints:
 * - Node.js standard library only (zero external packages, zero network).
 * - Strictly separates read-only input, independent prediction, and gold-label scoring.
 * - When running an extractor subprocess, pipes ONLY the read-only input JSON via stdin.
 * - Evaluation output contains ONLY aggregate statistics and anonymous item IDs
 *   (never emits subjects, bodies, addresses, companies, positions, or URLs).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SAFE_ANONYMOUS_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

function normalizeText(value) {
  if (value === null || value === undefined) return null;
  return String(value).trim();
}

function makeAnonymousIdMap(expected, { forceAnonymize = false } = {}) {
  const map = new Map();
  let counter = 1;
  for (const row of expected) {
    const rawId = String(row.id ?? '');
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
 * Run an external/local offline extractor script by piping ONLY read-only input JSON to stdin.
 * Gold labels are never passed to the subprocess.
 */
export function runExtractorProcess({ inputJson, extractorScript, command }) {
  let result;
  if (extractorScript) {
    result = spawnSync(process.execPath, [extractorScript], {
      input: inputJson,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, ZAKOJOB_OFFLINE_EVAL: '1' },
    });
  } else if (command) {
    result = spawnSync(command, {
      input: inputJson,
      encoding: 'utf8',
      shell: true,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, ZAKOJOB_OFFLINE_EVAL: '1' },
    });
  } else {
    throw new Error('Either extractorScript or command must be provided.');
  }

  if (result.error) {
    throw new Error(`Failed to run extractor: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`Extractor exited with status ${result.status}: ${(result.stderr || '').trim()}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Extractor stdout is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Extractor stdout JSON must be an array.');
  }
  return parsed;
}

/**
 * Score independent predictions against gold labels.
 * Output strictly contains only numeric statistics, field-error tags, and anonymous IDs.
 */
export function evaluatePredictions(expected, predictions, options = {}) {
  if (!Array.isArray(expected)) throw new TypeError('expected must be an array');
  if (!Array.isArray(predictions)) throw new TypeError('predictions must be an array');

  const dataset = options.dataset ?? 'synthetic';
  const mode = options.mode ?? 'independent_prediction';
  const forceAnonymize = Boolean(options.anonymizeIds);
  const excludeIds = new Set(options.excludeIds ?? []);

  const activeExpected = expected.filter((row) => !excludeIds.has(String(row.id)));
  const anonIdMap = makeAnonymousIdMap(activeExpected, { forceAnonymize });

  const predById = new Map();
  let duplicatePredictionCount = 0;
  let extraPredictionCount = 0;
  const activeExpectedIds = new Set(activeExpected.map((row) => String(row.id)));

  for (const pred of predictions) {
    const id = String(pred?.id ?? '');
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
    const anonId = anonIdMap.get(rawId);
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
      const p = pred.decision === 'propose' && pred.interview && typeof pred.interview === 'object'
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

      const linkOk = p !== null && (p.entryLinkIndex ?? null) === (g.entryLinkIndex ?? null);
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
    command: null,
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
    else if (arg === '--command') opts.command = argv[++i];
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
          '  node scripts/interview-mail-eval.mjs --expected <expected.json> --predictions <predictions.json> [--format json|markdown]',
          '  node scripts/interview-mail-eval.mjs --input <messages.json> --expected <expected.json> --extractor <script.mjs> [--out-predictions <file>] [--format json|markdown]',
        ].join('\n') + '\n',
      );
      process.exit(0);
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.expected) {
    throw new Error('Missing required --expected <path>');
  }

  const expected = JSON.parse(readFileSync(opts.expected, 'utf8'));
  let predictions;

  if (opts.predictions) {
    predictions = JSON.parse(readFileSync(opts.predictions, 'utf8'));
  } else if (opts.extractor || opts.command) {
    if (!opts.input) {
      throw new Error('Missing required --input <path> when running --extractor or --command');
    }
    const inputJson = readFileSync(opts.input, 'utf8');
    predictions = runExtractorProcess({
      inputJson,
      extractorScript: opts.extractor,
      command: opts.command,
    });
    if (opts.outPredictions) {
      writeFileSync(opts.outPredictions, `${JSON.stringify(predictions, null, 2)}\n`, 'utf8');
    }
  } else {
    throw new Error('Provide either --predictions <path>, --extractor <script.mjs>, or --command <cmd>');
  }

  const report = evaluatePredictions(expected, predictions, {
    dataset: opts.dataset,
    mode: opts.mode,
    anonymizeIds: opts.anonymizeIds,
    excludeIds: opts.excludeIds,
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
    process.stderr.write(`Eval error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
