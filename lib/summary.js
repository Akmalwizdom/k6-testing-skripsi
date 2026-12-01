import {
  CACHE_STATE,
  CONDITION,
  DURATION,
  MATRIX_ID,
  REPEAT,
  THROTTLER_STATE,
  RUN_ID,
  TARGET_SYSTEM,
  VUS,
} from '../config/env.js';

function values(data, name) {
  return data.metrics[name]?.values || {};
}

function taggedMetricEntries(data, name, tags) {
  return Object.entries(data.metrics).filter(([key]) => {
    if (!key.startsWith(`${name}{`)) return false;
    const tagList = key.slice(name.length + 1, -1).split(',').map((tag) => tag.trim());
    return tags.every((tag) => tagList.includes(tag));
  });
}

function taggedValues(data, name, tags) {
  return taggedMetricEntries(data, name, tags)[0]?.[1]?.values || null;
}

function taggedCounterCount(data, name, tags) {
  const entries = taggedMetricEntries(data, name, tags);
  if (entries.length) return entries.reduce((sum, entry) => sum + (entry[1].values?.count || 0), 0);
  return values(data, name).count || 0;
}

export function createSummaryHandler(endpointName, systemName = TARGET_SYSTEM) {
  return function (data) {
    const measureRequestMetric = taggedValues(data, 'http_reqs', ['phase:measure']);
    const warmupRequestMetric = taggedValues(data, 'http_reqs', ['phase:warmup']);
    const count = measureRequestMetric?.count || 0;
    const customMeasureRequests = taggedCounterCount(data, 'measure_requests', ['phase:measure']);
    const customFailures = taggedCounterCount(data, 'measure_failures', ['phase:measure']);
    const failedMetric = taggedValues(data, 'http_req_failed', ['phase:measure']);
    const failedRate = failedMetric?.rate !== undefined
      ? failedMetric.rate * 100
      : (count ? customFailures / count * 100 : 0);
    const failures = failedMetric?.rate !== undefined ? Math.round(count * failedMetric.rate) : customFailures;
    const latency = taggedValues(data, 'http_req_duration', ['phase:measure', 'expected_response:true'])
      || {};
    const seconds = Number.parseFloat(DURATION) || 60;
    const invalidCount = taggedCounterCount(data, 'invalid_run', ['phase:measure']);
    const summaryData = {
      system: systemName,
      backend: systemName,
      condition: CONDITION,
      endpoint: endpointName,
      vus: VUS,
      run: REPEAT,
      repeat: REPEAT,
      run_id: RUN_ID,
      matrix_id: MATRIX_ID,
      started_at: __ENV.RUN_STARTED_AT || null,
      finished_at: new Date().toISOString(),
      k6_version: __ENV.K6_VERSION || 'unknown',
      cache_state: CACHE_STATE,
      throttler_state: THROTTLER_STATE,
      phase: 'measure',
      measurement_duration_seconds: seconds,
      total_requests: count,
      custom_measure_requests: customMeasureRequests,
      measurement_request_counts_match: measureRequestMetric?.count === customMeasureRequests,
      warmup_requests_excluded: warmupRequestMetric?.count || 0,
      throughput_rps: Number((count / seconds).toFixed(3)),
      duration_avg_ms: Number((latency.avg || 0).toFixed(2)),
      duration_p50_ms: Number((latency.med || 0).toFixed(2)),
      duration_p95_ms: Number((latency['p(95)'] || 0).toFixed(2)),
      duration_p99_ms: Number((latency['p(99)'] || 0).toFixed(2)),
      duration_max_ms: Number((latency.max || 0).toFixed(2)),
      failed_requests: failures,
      failed_rate_pct: Number(failedRate.toFixed(3)),
      failures_4xx: taggedCounterCount(data, 'failures_4xx', ['phase:measure']),
      failures_5xx: taggedCounterCount(data, 'failures_5xx', ['phase:measure']),
      failures_429: taggedCounterCount(data, 'failures_429', ['phase:measure']),
      failures_timeout: taggedCounterCount(data, 'failures_timeout', ['phase:measure']),
      average_response_bytes: Number((taggedValues(data, 'measure_response_bytes', ['phase:measure'])?.avg || 0).toFixed(2)),
      average_response_rows: Number((taggedValues(data, 'measure_response_rows', ['phase:measure'])?.avg || 0).toFixed(2)),
      valid: invalidCount === 0
        && measureRequestMetric?.count !== undefined
        && measureRequestMetric.count === customMeasureRequests
        && failures === 0,
      invalid_run_count: invalidCount,
      invalid_reason: invalidCount > 0
        ? 'run membatalkan iterasi karena dataset/pool habis'
        : (measureRequestMetric?.count === undefined
          ? 'submetrik http_reqs fase measure tidak tersedia'
          : (measureRequestMetric.count !== customMeasureRequests
            ? 'jumlah native http_reqs dan counter measure_requests berbeda'
            : (failures > 0 ? `${failures} request gagal pada fase measure` : undefined))),
      raw_metrics: data.metrics,
    };

    const output = __ENV.RUN_RESULT_FILE ||
      `${__ENV.K6_RESULTS_DIR || '../results'}/${systemName}-${endpointName}-vu${VUS}-run${RUN_ID}.json`;
    const text = [
      `[${systemName}] ${endpointName} | ${VUS} VU | run ${REPEAT}`,
      `Measure requests: ${count} (${summaryData.throughput_rps} req/s)`,
      `Latency avg/p50/p95/p99/max: ${summaryData.duration_avg_ms}/${summaryData.duration_p50_ms}/${summaryData.duration_p95_ms}/${summaryData.duration_p99_ms}/${summaryData.duration_max_ms} ms`,
      `Error rate: ${summaryData.failed_rate_pct}% | 4xx=${summaryData.failures_4xx}, 5xx=${summaryData.failures_5xx}, 429=${summaryData.failures_429}, timeout=${summaryData.failures_timeout}`,
      `Valid: ${summaryData.valid}`,
    ].join('\n') + '\n';

    return { stdout: text, [output]: JSON.stringify(summaryData, null, 2) };
  };
}
