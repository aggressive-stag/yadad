// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { useEffect, useState } from "react";
import { describe, expect, test } from "vitest";
import { waitForRows, waitForSettled } from "./wait.js";

function Late({ rows }: { rows: number }) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLoaded(true), 30);
    return () => clearTimeout(t);
  }, []);
  return (
    <div data-yadad-table-view="t" aria-busy={!loaded}>
      {loaded && Array.from({ length: rows }, (_, i) => <div key={i} data-testid={`row-${i}`} />)}
    </div>
  );
}

// Card 127: the renderer's table contract. While a read is in flight the view draws no rows, sets no busy
// marker of its own, and its empty cell says "Loading…"; once the read lands it draws the rows, or the
// empty words when there are none. A view that reports nothing as busy must not settle a wait.
function ReadingTable({ rows, ms }: { rows: number; ms: number }) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLoaded(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return (
    <div data-yadad-table-view="t">
      {loaded ? (
        rows === 0 ? (
          <table><tbody><tr><td colSpan={1}>No records yet.</td></tr></tbody></table>
        ) : (
          <table><tbody>{Array.from({ length: rows }, (_, i) => <tr key={i}><td data-testid={`row-${i}`} /></tr>)}</tbody></table>
        )
      ) : (
        <table><tbody><tr><td colSpan={1}>Loading…</td></tr></tbody></table>
      )}
    </div>
  );
}

describe("waiting for views", () => {
  test("waitForRows waits through the busy state, optionally for an exact count", async () => {
    const { container } = render(<Late rows={3} />);
    expect(container.querySelectorAll('[data-testid^="row-"]')).toHaveLength(0);
    expect(await waitForRows(container, { view: "t", count: 3 })).toHaveLength(3);
  });

  test("waitForSettled returns once nothing is busy", async () => {
    const { container } = render(<Late rows={1} />);
    await waitForSettled(container);
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });

  test("waitForSettled does not return before a table has read its rows", async () => {
    const { container } = render(<ReadingTable rows={2} ms={30} />);
    await waitForSettled(container);
    expect(container.querySelectorAll('[data-testid^="row-"]')).toHaveLength(2);
  });

  test("a table that reads to empty still settles, and is not skipped", async () => {
    const { container } = render(<ReadingTable rows={0} ms={30} />);
    await waitForSettled(container);
    expect(container.textContent).not.toContain("Loading…");
    expect(container.querySelectorAll('[data-testid^="row-"]')).toHaveLength(0);
  });
});
