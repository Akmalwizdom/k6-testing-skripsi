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

function taggedValues(data, name, tags) {
  const entry = Object.entries(data.metrics).find(([key]) => {
    if (!key.startsWith(`${name}{`)) return false;
    return tags.every((tag) => key.includes(tag));
  });
  return entry?.[1]?.values || null;
}

export function createSummaryHandler(endpointName, systemName = TARGET_SYSTEM) {
  return function (data) {
    const count = values(data, 'measure_requests').count || 0;
    const customFailures = values(data, 'measure_failures').count || 0;
    const failedMetric = taggedValues(data, 'http_req_failed', ['phase:measure']);
    const failedRate = failedMetric?.rate !== undefined
      ? failedMetric.rate * 100
      : (count ? customFailures / count * 100 : 0);
    const failures = failedMetric?.rate !== undefined ? Math.round(count * failedMetric.rate) : customFailures;
    const latency = taggedValues(data, 'http_req_duration', ['phase:measure', 'expected_response:true'])
      || values(data, 'measure_success_latency');
    const seconds = Number.parseFloat(DURATION) || 60;
    const invalidCount = values(data, 'invalid_run').count || 0;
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
      throughput_rps: Number((count / seconds).toFixed(3)),
      duration_avg_ms: Number((latency.avg || 0).toFixed(2)),
      duration_p50_ms: Number((latency.med || 0).toFixed(2)),
      duration_p95_ms: Number((latency['p(95)'] || 0).toFixed(2)),
      duration_p99_ms: Number((latency['p(99)'] || 0).toFixed(2)),
      duration_max_ms: Number((latency.max || 0).toFixed(2)),
      failed_requests: failures,
      failed_rate_pct: Number(failedRate.toFixed(3)),
      failures_4xx: values(data, 'failures_4xx').count || 0,
      failures_5xx: values(data, 'failures_5xx').count || 0,
      failures_429: values(data, 'failures_429').count || 0,
      failures_timeout: values(data, 'failures_timeout').count || 0,
      average_response_bytes: Number((values(data, 'measure_response_bytes').avg || 0).toFixed(2)),
      average_response_rows: Number((values(data, 'measure_response_rows').avg || 0).toFixed(2)),
      valid: invalidCount === 0,
      invalid_run_count: invalidCount,
      raw_metrics: data.metrics,
    };

    const output = __ENV.RUN_RESULT_FILE ||
      `${__ENV.K6_RESULTS_DIR || '../results'}/${systemName}-${endpointName}-vu${VUS}-run${RUN_ID}.json`;
    const text = [
      `[${systemName}] ${endpointName} | ${VUS} VU | run ${RUN_ID}`,
      `Measure requests: ${count} (${summaryData.throughput_rps} req/s)`,
      `Latency avg/p50/p95/p99/max: ${summaryData.duration_avg_ms}/${summaryData.duration_p50_ms}/${summaryData.duration_p95_ms}/${summaryData.duration_p99_ms}/${summaryData.duration_max_ms} ms`,
      `Error rate: ${summaryData.failed_rate_pct}% | 4xx=${summaryData.failures_4xx}, 5xx=${summaryData.failures_5xx}, 429=${summaryData.failures_429}, timeout=${summaryData.failures_timeout}`,
      `Valid: ${summaryData.valid}`,
    ].join('\n') + '\n';

    return { stdout: text, [output]: JSON.stringify(summaryData, null, 2) };
  };
}
