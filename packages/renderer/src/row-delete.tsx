import { adapterFailure, canDelete } from "@yadad/runtime";
import type { DataAdapter, DataRecord, DocumentError, EntityDocument, Registry, ResolvedViewer, TableDelete } from "@yadad/core";
import { useState } from "react";
import type { ReactNode } from "react";
import { renderDisplay } from "./fields.js";
import type { FieldFormatting } from "./fields.js";
import { useUnits } from "./units.js";
import { useRecordWrites } from "./record-writes.js";
import { useReferences } from "./references.js";
import type { ReferenceWant } from "./references.js";

/** What the row-delete hook hands the table: the per-row gate, the dialog opener, and the channels a refusal and an announcement travel on. */
export interface RowDelete {
  /** Whether this row gets a Delete button: the view offers delete and the record's `can.delete` is not false. */
  readonly offered: (record: DataRecord) => boolean;
  /** Opens the confirm dialog for a record. */
  readonly open: (record: DataRecord) => void;
  /** Refusal lines to show beside the table's other errors; undefined when nothing was refused. */
  readonly failures: readonly DocumentError[] | undefined;
  /** What the delete said, for the status line; undefined when nothing was announced. */
  readonly announcement: string | undefined;
  /** The confirm dialog, or null. */
  readonly dialog: ReactNode;
}

/**
 * The row delete of one table (card 119): when the view carries `delete`, every row the server has not
 * withheld (`can.delete` is not false) gets a Delete button. A press always asks first — a destructive
 * write with no undo — in a dialog built from the view's `confirm`, or built-in words when it has none;
 * confirming removes the record through the protocol's DELETE, sending the row's loaded version as
 * `baseVersion`, so a record changed elsewhere is a conflict the table shows instead of deleting over.
 * A refusal (409, 403, 404, a network failure) becomes summary lines and the view reads again: nothing
 * is ever a silent success. The table draws the button and the returned dialog; the component only
 * provides the modal behaviour.
 */
export function useRowDelete(options: {
  readonly entity: EntityDocument;
  /** The view's `delete` key: absent, the table offers no delete. */
  readonly delete: TableDelete | undefined;
  readonly viewer: ResolvedViewer;
  readonly registry: Registry<ReactNode>;
  readonly adapter: DataAdapter | undefined;
  /** Refresh the view's records after a delete ran or was refused. */
  readonly reload: () => void;
  /** Called once after a **successful** delete, never after a refused one (same contract as the renderers' `onChanged`). */
  readonly onChanged?: () => void;
  /** Where announcements go: a view with its own announcement state injects it. Without it the hook keeps its own. */
  readonly announce?: (text: string) => void;
  /** The documents of the entities that reference fields point at: a `subjectField` that is a reference shows its target's label. */
  readonly entities?: ReadonlyMap<string, EntityDocument>;
  /** How dates and times in the subject line are formatted, as in a table cell. */
  readonly formatting?: FieldFormatting;
  /** What a record is called in the announcement and the Delete button, as the table's first column names it. */
  readonly nameOf?: (record: DataRecord) => string;
}): RowDelete {
  const { entity, registry, adapter, reload, entities, formatting } = options;
  const confirm = options.delete?.confirm;
  const [deleting, setDeleting] = useState<{ readonly record: DataRecord; readonly working: boolean } | undefined>(undefined);
  const [failures, setFailures] = useState<readonly DocumentError[] | undefined>(undefined);
  const [announcement, setAnnouncement] = useState<string | undefined>(undefined);
  const units = useUnits(entity, options.viewer);
  const writes = useRecordWrites(adapter);
  const { Button, Dialog } = registry.layout;

  // RFC 0011 item 2: the subject line is the named field's display, exactly as a table cell draws it.
  const subjectField = confirm?.subjectField === undefined ? undefined : entity.fields.find((f) => f.id === confirm.subjectField);
  const subjectId = subjectField?.type === "reference" && deleting !== undefined ? deleting.record.values[subjectField.id] : undefined;
  const subjectWants: readonly ReferenceWant[] = subjectField?.type === "reference" && typeof subjectId === "string" && subjectId !== "" ? [{ field: subjectField, id: subjectId }] : [];
  const subjectReferences = useReferences(adapter, entities, [], subjectWants);

  const say = (text: string): void => {
    if (options.announce !== undefined) options.announce(text);
    else setAnnouncement(text);
  };

  const openDelete = (record: DataRecord): void => {
    if (options.delete === undefined) return;
    setFailures(undefined);
    setDeleting({ record, working: false });
  };

  const closeDialog = (): void => setDeleting(undefined);

  const run = (record: DataRecord): void => {
    if (adapter === undefined || deleting?.working === true || writes.busy(entity.id, record.id)) return;
    setFailures(undefined);
    setDeleting({ record, working: true });
    const flight = writes.start(entity.id, record);
    void (async () => {
      try {
        // The guard is the version the client last read: a delete of a record changed since is a conflict.
        await adapter.delete(entity.id, record.id, { entityRevision: entity.revision, baseVersion: record.version });
        setDeleting(undefined);
        // The view takes the answered record now: the row leaves at once, the reload confirms it.
        flight.answered(null);
        const name = options.nameOf?.(record) ?? "";
        say(name === "" ? "Deleted." : `Deleted ${name}.`);
        reload();
        options.onChanged?.(); // neighbours (a dashboard's counts and stats) refresh too
      } catch (error) {
        flight.failed();
        setDeleting(undefined);
        // Refused: nothing was deleted. The server's refusal goes to the summary and the view reads again.
        setFailures(adapterFailure(error));
        reload();
      }
    })();
  };

  const offered = (record: DataRecord): boolean => options.delete !== undefined && canDelete(record);

  const rendered: ReactNode =
    deleting === undefined || Dialog === undefined
      ? null
      : (
          <Dialog label={confirm?.title ?? "Delete"} onClose={closeDialog}>
            <p>{confirm?.message ?? "Delete this record?"}</p>
            {subjectField !== undefined && (
              <p data-yadad-confirm-subject="">{renderDisplay(registry, units.field(subjectField, deleting.record), deleting.record.values[subjectField.id], subjectReferences, formatting)}</p>
            )}
            <Button label="Cancel" type="button" variant="secondary" disabled={deleting.working} onPress={closeDialog} />
            <Button
              label={confirm?.confirmLabel ?? "Delete"}
              type="button"
              variant="primary"
              disabled={deleting.working || writes.busy(entity.id, deleting.record.id)}
              tone={confirm?.tone ?? "danger"}
              onPress={() => run(deleting.record)}
            />
          </Dialog>
        );

  return { offered, open: openDelete, failures, announcement, dialog: rendered };
}

/**
 * A table that offers delete needs a dialog to ask in (card 119), merged into the ErrorSummary that
 * replaces the view (same channel as `recordActionSetupErrors`). A table that offers no delete never errors.
 */
export function rowDeleteSetupErrors(view: { readonly id: string; readonly delete?: TableDelete | undefined }, registry: Registry<ReactNode>): readonly DocumentError[] {
  if (view.delete === undefined || registry.layout.Dialog !== undefined) return [];
  return [
    {
      path: "/layout/Dialog",
      code: "required",
      message: `View ${view.id} offers a row delete, which asks first in a dialog, and this registry does not provide one.`,
      hint: "Register a layout.Dialog component, or remove delete from the view.",
    },
  ];
}