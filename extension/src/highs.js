/**
 * HiGHS, an open source solver for integer programs (https://highs.dev), compiled to WebAssembly.
 * It runs for seconds without a break, so never load it in the page: see ../background.js and
 * ../background-firefox.js.
 */
import load from '../vendor/highs/highs.mjs';

/** Whatever is asked for, nothing runs longer than this. Browsers end a background script after about 30 seconds. */
const LONGEST = 20_000;

const OPTIONS = {
  output_flag: false,
  // Scores are whole cents: a plan is the best one if no other can be a full cent cheaper.
  mip_rel_gap: 0,
  mip_abs_gap: 0.99,
  // Measured on 24 carts: without these a proof takes about half the time.
  mip_allow_restart: false,
  mip_heuristic_run_rins: false,
  mip_heuristic_run_root_reduced_cost: false,
};

let loading = null;

/**
 * Finds whole numbers `x` with the lowest cost.
 *
 * @typedef {{ offset: number, cost: number[], most: number[], lower: (number | null)[], upper: (number | null)[],
 *   starts: number[], indices: number[], values: number[] }} Task
 *   One column per number, between 0 and `most`. Rows limit sums of them, null for no limit:
 *   row r has the entries starts[r] to starts[r + 1] of `indices` (columns) and `values` (factors).
 * @param {{ task: Task, start?: number[] | null, timeMs: number }} job `start`: a solution to begin with
 * @returns {Promise<{ x: number[] | null, bound: number | null, proven: boolean }>}
 *   `x`: the best numbers found, null if there are none. `bound`: no solution costs less, null if
 *   nothing is known. `proven`: `x` is the best solution, or there is none.
 */
export async function solve({ task, start, timeMs }) {
  // HiGHS doesn't look at the rows if there are no numbers to find.
  if (!task.cost.length) {
    const fits = task.lower.every((v) => (v ?? 0) <= 0) && task.upper.every((v) => (v ?? 0) >= 0);
    return { x: fits ? [] : null, bound: fits ? task.offset : null, proven: true };
  }
  loading ??= load().catch((error) => {
    loading = null;
    throw error;
  });
  const highs = await loading;
  const { infinity, constants } = highs;
  const columns = task.cost.length;
  const rows = task.lower.length;
  const model = highs.createModel({
    numCols: columns,
    numRows: rows,
    offset: task.offset,
    colCost: task.cost,
    colLower: new Float64Array(columns),
    colUpper: task.most,
    integrality: new Int32Array(columns).fill(1),
    rowLower: task.lower.map((v) => v ?? -infinity),
    rowUpper: task.upper.map((v) => v ?? infinity),
    matrix: { format: 'csr', numRows: rows, numCols: columns, starts: task.starts, indices: task.indices, values: task.values },
  });
  try {
    model.options.set({ ...OPTIONS, time_limit: Math.min(LONGEST, timeMs) / 1000 });
    if (start) model.setSolution({ colValue: start });
    model.run();
    const status = model.getModelStatus();
    const { optimal, infeasible, unboundedOrInfeasible, timeLimit } = constants.modelStatus;
    if (![optimal, infeasible, unboundedOrInfeasible, timeLimit].includes(status)) throw new Error(`HiGHS ended with status ${status}`);
    const found = model.info.get('primal_solution_status') === constants.solutionStatus.feasible;
    const bound = model.info.get('mip_dual_bound');
    return {
      x: found ? Array.from(model.getSolution().colValue) : null,
      bound: Number.isFinite(bound) ? bound : null,
      proven: status !== timeLimit,
    };
  } finally {
    model.dispose();
  }
}
