// Wait for a yadad view to finish loading, instead of racing it. Both helpers
// poll with Testing Library's `waitFor`; neither uses a fixed delay.
import { waitFor } from "@testing-library/dom";

/** What counts as a draw of one row: a table row, a board card or a calendar entry of the mock registry (not a row's action bar). */
const MOCK_ROWS = '[data-testid^="row-"]:not([data-testid^="row-actions-"]), [data-testid^="card-"], [data-testid^="entry-"]';

/** What a view that is still loading reports: `aria-busy`, a loading quick filter, or the series widget's loading marker. */
const BUSY = '[aria-busy="true"], [data-yadad-filter-loading], [data-testid="series-loading"]';

/**
 * Card 127: a table view reports nothing as busy while it reads its rows. During a read it draws no rows and
 * its empty cell says "Loading…"; once the read lands it draws the rows, or the empty words when there are
 * none. A view that is still reading must not settle a wait, or the helper returns before the rows are there.
 * The empty cell is only drawn when no rows are, so a table that has rows is never "still reading", and a
 * table that reads to empty settles as soon as its empty words replace "Loading…".
 */
function tableStillReading(view: HTMLElement): boolean {
  if (view.querySelector(MOCK_ROWS) !== null) return false;
  return (view.textContent ?? "").includes("Loading…");
}

/** Options for {@link waitForRows}. */
export interface WaitForRowsOptions {
  /** Only look inside this view (the renderer's `data-yadad-table-view`, `-board-view` or `-calendar-view` id). */
  readonly view?: string;
  /** Wait until exactly this many rows are drawn. Without it, wait for at least one. */
  readonly count?: number;
  /** A CSS selector for one drawn row, when the registry is not the mock registry. */
  readonly rowSelector?: string;
}

function scope(container: HTMLElement, view: string | undefined): HTMLElement {
  if (view === undefined) return container;
  const found = container.querySelector<HTMLElement>(`[data-yadad-table-view="${view}"], [data-yadad-board-view="${view}"], [data-yadad-calendar-view="${view}"]`);
  if (found === null) throw new Error(`No view "${view}" is drawn yet.`);
  return found;
}

/** Every table view at or under `root` that is still reading its rows (card 127): no rows drawn, empty cell saying "Loading…". */
function readingTables(root: HTMLElement): HTMLElement[] {
  const candidates = [root, ...root.querySelectorAll<HTMLElement>("[data-yadad-table-view]")];
  return candidates.filter((el) => el.hasAttribute("data-yadad-table-view") && tableStillReading(el));
}

function assertSettled(container: HTMLElement): void {
  const busy = container.querySelectorAll(BUSY);
  if (busy.length > 0) throw new Error(`${busy.length} element(s) still report loading.`);
  const reading = readingTables(container);
  if (reading.length > 0) throw new Error(`${reading.length} table view(s) are still reading their rows.`);
}

/** Options for {@link waitForSettled}. */
export interface WaitForSettledOptions {
  /**
   * Give up after this many milliseconds instead of Testing Library's default of 1000. A bounded wait lets a
   * test that deliberately holds a read (or gates a save) assert the loading state without hanging: the wait
   * returns as soon as the view settles, or gives up at the bound. The caller swallows the timeout when the
   * loading state is the thing under test.
   */
  readonly timeout?: number;
}

/** Wait until nothing under `container` reports busy. Returns the container. */
export async function waitForSettled(container: HTMLElement = document.body, options: WaitForSettledOptions = {}): Promise<HTMLElement> {
  await waitFor(() => assertSettled(container), { timeout: options.timeout ?? 1000 });
  return container;
}

/** Wait until the view has stopped loading and its rows are drawn (exactly `count` of them when given). Returns the rows. */
export async function waitForRows(container: HTMLElement = document.body, options: WaitForRowsOptions = {}): Promise<HTMLElement[]> {
  const { view, count, rowSelector = MOCK_ROWS } = options;
  let rows: HTMLElement[] = [];
  await waitFor(() => {
    const root = scope(container, view);
    assertSettled(root);
    rows = [...root.querySelectorAll<HTMLElement>(rowSelector)];
    if (count === undefined ? rows.length === 0 : rows.length !== count) {
      throw new Error(`Expected ${count ?? "some"} drawn row(s), found ${rows.length}.`);
    }
  });
  return rows;
}
