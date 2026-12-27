// The row action panel shared by the table, calendar and board editors: a table opened in place
// (`{ field, to }`, RFC 0003) or any view the app shows (`{ field, param }`, RFC 0013 item 2).

import { ROW_ACTION_LABEL_MAX, isRowParamBinding } from "@yadad/core";
import type { BoardView, CalendarView, EntityDocument, Field, ParamDeclaration, Registry, RowAction, RowBinding, RowParamBinding, TableView, ViewerDocument, ViewDocument } from "@yadad/core";
import { useState } from "react";
import type { ReactNode } from "react";
import type { EditorResult } from "./save-result.js";
import { asText, choiceField, pickLabel, propertyInput, toolbarStyle } from "./ui.js";
import { ViewerRule } from "./viewer-rule.js";
import { rowActionViews, setRowActionVisibleWhen, setViewRowAction } from "./views.js";
import type { RowActionContext } from "./views.js";

const IN_PLACE = "In place, filtered (a table)";
const BY_APP = "Shown by the app, with params";
const RECORD_ID = { id: "id", label: "Record id" };

/** Whether a field's value can fill a param (the validator's rule, to offer only those). */
function fills(from: { readonly id: string; readonly label: string } | Field, param: ParamDeclaration, entity: EntityDocument): boolean {
  if (!("type" in from)) return param.type === "reference" && param.entity === entity.id;
  if (from.type === "select") return param.type === "text";
  return from.type === param.type && (from.type !== "reference" || (param.type === "reference" && param.entity === from.entity));
}

const sameKind = (a: Field, b: Field): boolean => a.type === b.type && (a.type !== "reference" || (b.type === "reference" && a.entity === b.entity));

const titleOf = (view: ViewDocument): string => ("title" in view && view.title ? `${view.title} (${view.id})` : view.id);

export interface RowActionSettingsProps {
  readonly view: TableView | CalendarView | BoardView;
  readonly entity: EntityDocument;
  readonly context: RowActionContext;
  readonly registry: Registry<ReactNode>;
  readonly viewer: ViewerDocument | undefined;
  readonly base: string;
  /** How the view's sentences start: "Clicking a row", "Activating an entry". */
  readonly activating: string;
  readonly run: (result: EditorResult, onOk?: () => void) => boolean;
  readonly announce: (message: string) => void;
}

export function RowActionSettings({ view, entity, context, registry, viewer, base, activating, run, announce }: RowActionSettingsProps): ReactNode {
  const { Button, Section } = registry.layout;
  const action = view.rowAction;
  const current: "to" | "param" | undefined = action === undefined ? undefined : action.bind.some(isRowParamBinding) ? "param" : "to";

  const views = rowActionViews(view, context);
  const paramViews = views.filter((v) => (v.params?.length ?? 0) > 0);
  const tables = views.filter((v): v is TableView => v.kind === "table");

  const [mode, setMode] = useState<"to" | "param" | undefined>(undefined);
  const [targetId, setTargetId] = useState<string | undefined>(undefined);
  const [fromId, setFromId] = useState<string | undefined>(undefined);
  const [destination, setDestination] = useState<string | undefined>(undefined);

  const kind = mode ?? current ?? (tables.length === 0 && paramViews.length > 0 ? "param" : "to");
  const targets: readonly ViewDocument[] = kind === "param" ? paramViews : tables;
  const target = targets.find((t) => t.id === (targetId ?? action?.open)) ?? targets[0];

  const froms: readonly (Field | typeof RECORD_ID)[] = kind === "param" && !entity.fields.some((f) => f.id === "id") ? [...entity.fields, RECORD_ID] : entity.fields;
  // Unpicked: for params, the first field that can fill one of the view's params, so there is something to set.
  const fitting = kind === "param" ? froms.find((f) => target?.params?.some((p) => fills(f, p, entity))) : undefined;
  const from = froms.find((f) => f.id === fromId) ?? fitting ?? froms[0];

  const targetEntity = target?.kind === "table" ? context.entities.find((e) => e.id === target.entity) : undefined;
  const toFields = kind === "to" && from && "type" in from ? (targetEntity?.fields.filter((f) => sameKind(from, f)) ?? []) : [];
  const toParams = kind === "param" && from ? (target?.params ?? []).filter((p) => fills(from, p, entity)) : [];
  const destinations: readonly { readonly id: string; readonly label: string }[] = kind === "to" ? toFields : toParams;
  const to = destinations.find((d) => d.id === destination) ?? destinations[0];

  const set = (next: RowAction | undefined, message: string): void => {
    run(setViewRowAction(view, entity, context, next), () => announce(message));
  };

  /** The new action: what the panel does not show (label, who it opens for) stays. */
  const build = (bind: RowAction["bind"]): RowAction => ({
    open: target!.id,
    bind,
    ...(action?.label !== undefined ? { label: action.label } : {}),
    ...(kind === "to" ? { mode: "replace" as const } : {}),
    ...(action?.visibleWhen !== undefined ? { visibleWhen: action.visibleWhen } : {}),
  });
  const picked: RowBinding | RowParamBinding | undefined = from && to ? (kind === "to" ? { field: from.id, to: to.id } : { field: from.id, param: to.id }) : undefined;
  const destinationOf = (b: RowBinding | RowParamBinding): string => (isRowParamBinding(b) ? b.param : b.to);
  const canAdd = action !== undefined && target !== undefined && action.open === target.id && current === kind && picked !== undefined;

  const describe = (a: RowAction): string => {
    const opened = views.find((v) => v.id === a.open);
    const openedEntity = opened?.kind === "table" ? context.entities.find((e) => e.id === opened.entity) : undefined;
    const fieldName = (id: string): string => entity.fields.find((f) => f.id === id)?.label ?? (id === "id" ? RECORD_ID.label : id);
    const pairs = a.bind.map((b) =>
      isRowParamBinding(b)
        ? `${fieldName(b.field)} as ${opened?.params?.find((p) => p.id === b.param)?.label ?? b.param}`
        : `${fieldName(b.field)} to ${openedEntity?.fields.find((f) => f.id === b.to)?.label ?? b.to}`,
    );
    const name = opened ? titleOf(opened) : a.open;
    return current === "param" ? `${activating} asks the app to open ${name}, passing ${pairs.join(", ")}.` : `${activating} opens ${name}, matching ${pairs.join(", ")}.`;
  };

  return (
    <Section id={`${base}-row-action`} title="Row action">
      {action ? <p>{describe(action)}</p> : <p>{`${activating} does nothing.`}</p>}
      {action && (
        <div data-yadad-editor-toolbar="" style={toolbarStyle}>
          {propertyInput(registry, `${base}-ra-label`, { id: "row_action_label", type: "text", label: "Button text (optional)", maxLength: ROW_ACTION_LABEL_MAX }, action.label ?? "", (v) => {
            const text = asText(v);
            const { label: _label, ...rest } = action;
            set(text === "" ? rest : { ...rest, label: text }, text === "" ? "Row action: button text removed." : "Row action: button text set.");
          })}
        </div>
      )}
      {action && viewer && <ViewerRule registry={registry} viewer={viewer} rule="Open rows" target="row action" condition={action.visibleWhen} otherwise="Rows open for everyone" onSet={(c) => run(setRowActionVisibleWhen(view, c), () => announce("Row action: updated who it opens for."))} />}
      <div data-yadad-editor-toolbar="" style={toolbarStyle}>
        {paramViews.length > 0 &&
          propertyInput(registry, `${base}-ra-mode`, choiceField("row_action_mode", "How it opens", [IN_PLACE, BY_APP]), kind === "param" ? BY_APP : IN_PLACE, (v) => {
            setMode(v === BY_APP ? "param" : "to");
            setTargetId(undefined);
            setDestination(undefined);
          })}
        {targets.length === 0 ? (
          <p>{kind === "param" ? "There is no view with params to open." : "There is no table view to open."}</p>
        ) : (
          <>
            {propertyInput(registry, `${base}-ra-open`, choiceField("row_action_open", kind === "param" ? "Open view" : "Open table", targets.map(titleOf)), target ? titleOf(target) : undefined, (v) => {
              setTargetId(targets.find((t) => titleOf(t) === v)?.id);
              setDestination(undefined);
            })}
            {propertyInput(registry, `${base}-ra-from`, choiceField("row_action_from", "Match this field", froms.map((f) => pickLabel(f, froms))), from && pickLabel(from, froms), (v) => {
              setFromId(froms.find((f) => pickLabel(f, froms) === v)?.id);
              setDestination(undefined);
            })}
            {destinations.length === 0 ? (
              <p>{kind === "param" ? `${target ? titleOf(target) : "The target"} has no param this field can fill.` : `${target ? titleOf(target) : "The target"} has no ${from && "type" in from ? from.type : "matching"} field to match.`}</p>
            ) : (
              propertyInput(registry, `${base}-ra-to`, choiceField("row_action_to", kind === "param" ? "With this param of the view" : "With this field of the target", destinations.map((d) => pickLabel(d, destinations))), to && pickLabel(to, destinations), (v) =>
                setDestination(destinations.find((d) => pickLabel(d, destinations) === v)?.id),
              )
            )}
            <Button
              label="Set row action"
              type="button"
              variant="secondary"
              disabled={!picked}
              onPress={() => set(build(kind === "to" ? [picked as RowBinding] : [picked as RowParamBinding]), `Row action set: opens ${titleOf(target!)}.`)}
            />
            {canAdd && (
              <Button
                label="Add to row action"
                type="button"
                variant="secondary"
                disabled={false}
                onPress={() => set(build([...action.bind.filter((b) => destinationOf(b) !== destinationOf(picked)), picked] as RowAction["bind"]), "Row action: binding added.")}
              />
            )}
          </>
        )}
        {action && <Button label="Remove row action" type="button" variant="secondary" disabled={false} onPress={() => set(undefined, "Row action removed.")} />}
      </div>
    </Section>
  );
}
