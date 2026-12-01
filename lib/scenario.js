import { Counter, Trend } from 'k6/metrics';
import { VUS, DURATION, WARMUP_DURATION, WARMUP_GRACEFUL_STOP, MEASURE_START_TIME, buildThresholds } from '../config/env.js';

export const measureRequests = new Counter('measure_requests');
export const measureFailures = new Counter('measure_failures');
export const failures4xx = new Counter('failures_4xx');
export const failures5xx = new Counter('failures_5xx');
export const failures429 = new Counter('failures_429');
export const failuresTimeout = new Counter('failures_timeout');
export const invalidRun = new Counter('invalid_run');
export const successLatency = new Trend('measure_success_latency', true);
export const responseBytes = new Trend('measure_response_bytes');
export const responseRows = new Trend('measure_response_rows');

export function scenarioOptions() {
  return {
    scenarios: {
      warmup: {
        executor: 'constant-vus',
        exec: 'warmup',
        vus: VUS,
        duration: WARMUP_DURATION,
        gracefulStop: WARMUP_GRACEFUL_STOP,
        tags: { phase: 'warmup' },
      },
      measure: {
        executor: 'constant-vus',
        exec: 'measure',
        vus: VUS,
        duration: DURATION,
        startTime: MEASURE_START_TIME,
        tags: { phase: 'measure' },
      },
    },
    thresholds: buildThresholds(),
    summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
  };
}

export function requestParams(endpoint, system, token) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return {
    headers,
    tags: { endpoint, system },
  };
}

export function recordResponse(res, phase) {
  if (phase !== 'measure') return;
  const tags = { phase };
  measureRequests.add(1, tags);

  const status = res.status || 0;
  const timedOut = /timeout/i.test(res.error || '') || res.error_code === 1050;
  if (status >= 400 || status === 0) measureFailures.add(1, tags);
  if (status >= 400 && status < 500) failures4xx.add(1, tags);
  if (status >= 500) failures5xx.add(1, tags);
  if (status === 429) failures429.add(1, tags);
  if (timedOut) failuresTimeout.add(1, tags);
  if (status > 0 && status < 400) successLatency.add(res.timings.duration, tags);
}

export function recordActivityResponse(res, phase, rows) {
  if (phase !== 'measure') return;
  const rawLength = Number(res.headers['Content-Length'] || res.headers['content-length']);
  const size = Number.isFinite(rawLength) && rawLength > 0
    ? rawLength
    : (typeof res.body === 'string' ? uncompressedUtf8Length(res.body) : 0);
  responseBytes.add(size, { phase });
  responseRows.add(rows, { phase });
}

function uncompressedUtf8Length(value) {
  return unescape(encodeURIComponent(value)).length;
}

export function abortInvalidRun(message) {
  invalidRun.add(1, { phase: 'measure', reason: message });
  return message;
}
