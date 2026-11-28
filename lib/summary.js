/**
 * Custom summary handler complying with prompt requirement:
 * 1. Writes full JSON summary to results/<system>-<endpoint>-<repeat>.json
 * 2. Emits concise terminal output with: total requests, req/s, avg, p95, % failed
 * 3. Records k6 version in output
 * 4. Fully offline-compatible (no external jslib HTTP download needed)
 */
export function createSummaryHandler(endpointName, systemName) {
  return function (data) {
    const repeat = __ENV.RUN_REPEAT || '1';
    const resultsDir = __ENV.K6_RESULTS_DIR || '../results';
    const jsonPath = `${resultsDir}/${systemName}-${endpointName}-${repeat}.json`;

    const reqsMetric = data.metrics.http_reqs;
    const durMetric = data.metrics.http_req_duration;
    const failMetric = data.metrics.http_req_failed;

    const totalRequests = reqsMetric ? reqsMetric.values.count : 0;
    const throughput = reqsMetric ? Number(reqsMetric.values.rate.toFixed(2)) : 0;
    const avgDuration = durMetric ? Number(durMetric.values.avg.toFixed(2)) : 0;
    const p95Duration = durMetric ? Number((durMetric.values['p(95)'] || 0).toFixed(2)) : 0;
    const failRate = failMetric ? Number((failMetric.values.rate * 100).toFixed(2)) : 0;

    const conciseText =
      `\n============================================================\n` +
      `[${systemName.toUpperCase()}] Endpoint: ${endpointName} | Run: #${repeat}\n` +
      `Total Requests : ${totalRequests}\n` +
      `Throughput     : ${throughput} req/s\n` +
      `Duration (avg) : ${avgDuration} ms\n` +
      `Duration (p95) : ${p95Duration} ms\n` +
      `Failed Rate    : ${failRate} %\n` +
      `============================================================\n`;

    const summaryData = {
      system: systemName,
      endpoint: endpointName,
      repeat: Number(repeat),
      timestamp: new Date().toISOString(),
      k6_version: __ENV.K6_VERSION || 'unknown',
      total_requests: totalRequests,
      throughput_rps: throughput,
      duration_avg_ms: avgDuration,
      duration_p95_ms: p95Duration,
      failed_rate_pct: failRate,
      raw_metrics: data.metrics,
    };

    const outputs = {
      stdout: conciseText,
    };
    outputs[jsonPath] = JSON.stringify(summaryData, null, 2);

    return outputs;
  };
}
