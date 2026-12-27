// RFC 0013 item 2: a row action with `{ field, param }` bindings. The renderer works out which view and which
// params a row stands for and hands them to the host's `onOpen`; it never draws the target itself.

import { isRowParamBinding } from "@yadad/core";
import type { DataRecord, DocumentError, EntityDocument, ParamValues, ResolvedViewer, RowAction, RowBinding, ViewDocument } from "@yadad/core";
import { bindingValues, rowActionVisible, rowOpenParams } from "@yadad/runtime";
import type { ReadyParams } from "@yadad/runtime";
import { useEffect, useRef } from "react";
import type { DocumentSet } from "./document-set.js";

/** What a press on a row asks the host to show: a view, and every param it is to be given. */
export interface OpenTarget {
  readonly view: string;
  readonly params: ParamValues;
}

/** The `to` bindings of an action: the in-place open. Empty for a `param` action. */
export const fieldBindings = (action: RowAction): readonly RowBinding[] => action.bind.filter((b): b is RowBinding => !isRowParamBinding(b));

/** True for a row action the host shows (`{ field, param }` bindings). */
export const opensThroughHost = (action: RowAction | undefined): boolean => action?.bind.some(isRowParamBinding) === true;

/** One view's `param` row action, ready to draw rows with. */
export interface HostRowAction {
  /** A problem with the action itself (no documents, or an unknown target). */
  readonly errors: readonly DocumentError[];
  /** Present when rows are to offer the open: the action applies, this viewer may use it, and the host takes it. */
  readonly target: ((record: DataRecord, ready: ReadyParams) => OpenTarget | undefined) | undefined;
  /** Hands the row's target to the host. Does nothing for a row that has none. */
  readonly open: (record: DataRecord, ready: ReadyParams) => void;
}

const NO_ERRORS: readonly DocumentError[] = [];

/** `action` is read only when it binds params; a `to` action gets an inert result. */
export function useHostRowAction(viewId: string, entity: EntityDocument, action: RowAction | undefined, documents: DocumentSet | undefined, viewer: ResolvedViewer | undefined, onOpen: ((target: OpenTarget) => void) | undefined): HostRowAction {
  const ours = action !== undefined && opensThroughHost(action);
  const view: ViewDocument | undefined = ours ? documents?.views.get(action.open) : undefined;
  const fail = (message: string, hint: string): readonly DocumentError[] => [{ path: "/rowAction/open", code: "invalid-value", message, hint }];
  const errors = !ours
    ? NO_ERRORS
    : !documents
      ? fail(`View "${viewId}" has a row action, but no documents were passed to look up "${action.open}".`, "Pass the document set as the documents prop.")
      : !view
        ? fail(`Row action opens "${action.open}", which is not a view in the document set.`, "Point rowAction.open at a view, or load that view.")
        : NO_ERRORS;
  const offered = ours && view !== undefined && viewer !== undefined && rowActionVisible(action, viewer);

  // Once per mounted view: not once per row, and not once per render.
  const unwired = offered && onOpen === undefined;
  const warnedUnwired = useRef(false);
  useEffect(() => {
    if (!unwired || warnedUnwired.current) return;
    warnedUnwired.current = true;
    console.warn(`yadad: view "${viewId}" opens "${action!.open}" from a row, but no onOpen was passed to the renderer, so its rows are plain.`);
  }, [unwired, viewId]);

  const warnedRejected = useRef(new Set<string>());
  const target =
    offered && onOpen !== undefined
      ? (record: DataRecord, ready: ReadyParams): OpenTarget | undefined => {
          const result = rowOpenParams(action.bind.filter(isRowParamBinding), bindingValues(record, entity), view, ready);
          if (result.status === "open") return { view: view.id, params: result.params };
          if (result.status === "rejected" && !warnedRejected.current.has(result.param)) {
            warnedRejected.current.add(result.param);
            console.warn(`yadad: view "${viewId}" has a record whose value param "${result.param}" of "${view.id}" can not take, so that record has no control to open it.`);
          }
          return undefined;
        }
      : undefined;

  return {
    errors,
    target,
    open: (record, ready) => {
      const next = target?.(record, ready);
      if (next) onOpen!(next);
    },
  };
}
