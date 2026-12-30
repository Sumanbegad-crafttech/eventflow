/**
 * Lightweight optional performance logger for server loaders/actions.
 * Disabled by default; enable with `EVENTFLOW_PERF_LOG=1`.
 */
export function isPerfLogEnabled(): boolean {
  return process.env.EVENTFLOW_PERF_LOG === "1";
}

export interface PerfTracker {
  route: string;
  markDbQuery: (ms: number) => void;
  markAdminApi: (ms: number) => void;
  finish: () => void;
}

export function startPerfTracker(route: string): PerfTracker {
  if (!isPerfLogEnabled()) {
    return {
      route,
      markDbQuery: () => {},
      markAdminApi: () => {},
      finish: () => {},
    };
  }
  const start = performance.now();
  let queryCount = 0;
  let dbMs = 0;
  let adminCalls = 0;
  let adminMs = 0;

  return {
    route,
    markDbQuery(ms: number) {
      queryCount += 1;
      dbMs += ms;
    },
    markAdminApi(ms: number) {
      adminCalls += 1;
      adminMs += ms;
    },
    finish() {
      const totalMs = performance.now() - start;
      console.info(
        JSON.stringify({
          perf: true,
          route,
          totalMs: Number(totalMs.toFixed(1)),
          queryCount,
          dbMs: Number(dbMs.toFixed(1)),
          adminCalls,
          adminMs: Number(adminMs.toFixed(1)),
        }),
      );
    },
  };
}
