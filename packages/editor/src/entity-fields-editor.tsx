import { useEditSession, FollowDocument } from "./follow-session.js";
import { ACTION_INPUT_FIELD_TYPES, FIELD_TYPES } from "@yadad/core";
import type { ActionConfirm, ActionConfirmTone, ActionInputDefault, ActionInputField, DocumentError, EntityDocument, Field, FieldType, FieldValue, RecordAction, RecordValues, Registry, SelectField, ViewerDocument, ViewDocument } from "@yadad/core";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { COMMON_PROPERTIES, FIELD_PROPERTIES, FIELD_TYPE_LABELS, fieldFromProperties, optionRowsFromValues, optionValuesFromRows, propertiesFromField } from "./field-options.js";
import type { OptionRowDraft } from "./field-options.js";
import { addAction, addActionInput, moveAction, removeAction, removeActionInput, setActionVisibleWhen, updateAction, updateActionInput } from "./actions.js";
import { ActionDefaultControls, defaultDraft } from "./starting-values-panel.js";
import type { DefaultDraft } from "./starting-values-panel.js";
import { builtOf, ConditionBuilder, draftFor } from "./condition-builder.js";
import type { ConditionDraft } from "./condition-builder.js";
import { addField, removeField, updateField } from "./fields.js";
import { renderInput } from "./inputs.js";
import { choiceField, describeCondition, propertyInput, warningList } from "./ui.js";
import type { EditSession } from "./session.js";
import { edit, isDirty, redo, undo } from "./session.js";
import { useReportChange } from "./report-change.js";

export interface EntityFieldsEditorProps {
  readonly entity: EntityDocument;
  /** Every view, so removing a field that is still in use can be refused. */
  readonly views: readonly ViewDocument[];
  readonly registry: Registry<ReactNode>;
  /**
   * The other entities, so a reference field can pick its target and display
   * field from lists. Without it those are typed as ids.
   */
  readonly entities?: readonly EntityDocument[];
  /**
   * The set's viewer document: with it, an action's visibility condition can
   * compare against viewer facts too (RFC 0007).
   */
  readonly viewer?: ViewerDocument | undefined;
  /** Receives the edited entity with its revision bumped. */
  readonly onSave: (entity: EntityDocument) => void;
  /** Receives the in-progress entity on each edit, undo or redo — the live preview and unsaved-JSON panel feed on this. */
  readonly onChange?: (entity: EntityDocument) => void;
  readonly onCancel: () => void;
}

interface PanelState {
  /** The field being edited, or undefined when adding a new one. */
  readonly editing?: string;
  readonly type: FieldType;
  readonly values: RecordValues;
  /** A select field's option rows (RFC 0008 item 5), kept while the panel is open. */
  readonly options?: readonly OptionRowDraft[] | undefined;
}

/** The Actions panel's form: the id is typed once and then fixed, as a field's is. */
interface ActionPanelState {
  /** The action being edited, or undefined when adding a new one. */
  readonly editing?: string;
  readonly values: RecordValues;
  /** The draft of the visibility condition, kept while the panel is open. */
  readonly draft?: ConditionDraft | undefined;
}

/** The panel for one input field of an action: same shape as the field panel, minus reference. */
interface InputPanelState {
  /** The input field being edited, or undefined when adding a new one. */
  readonly editing?: string;
  readonly type: (typeof ACTION_INPUT_FIELD_TYPES)[number];
  readonly values: RecordValues;
  /** The input's `default` (RFC 0013 item 3). */
  readonly fallback: DefaultDraft;
}

const INPUT_TYPE_LABELS = ACTION_INPUT_FIELD_TYPES.map((t) => FIELD_TYPE_LABELS[t]);

const inputTypeChooser: SelectField = {
  id: "type",
  type: "select",
  label: "What should they type?",
  required: true,
  options: { source: "static", values: INPUT_TYPE_LABELS },
};

const CONFIRM_TONE_LABELS: { readonly [K in ActionConfirmTone]: string } = { neutral: "Neutral", danger: "Danger" };

const ACTION_PANEL_PROPERTIES: readonly Field[] = [
  { id: "id", type: "text", label: "Id", required: true },
  { id: "label", type: "text", label: "Label", required: true },
  { id: "confirmTitle", type: "text", label: "Confirm title (optional)" },
  { id: "confirmMessage", type: "text", label: "Confirm message (optional; a confirm dialog exists only with a message)" },
  { id: "confirmLabel", type: "text", label: "Confirm button label (optional)" },
  choiceField("confirmTone", "Confirm tone", Object.values(CONFIRM_TONE_LABELS)),
];

const NO_SUBJECT = "(none)";
const subjectLabel = (f: Field): string => `${f.label} (${f.id})`;

/** The confirm-subject picker: none, or one field of the entity (RFC 0011 item 2). */
const subjectOf = (id: string, fields: readonly Field[]): string => {
  const f = fields.find((x) => x.id === id);
  return f === undefined ? NO_SUBJECT : subjectLabel(f);
};

const subjectPicker = (fields: readonly Field[]): Field => choiceField("confirmSubject", "Name the record with", [NO_SUBJECT, ...fields.map(subjectLabel)]);

/** The panel values as a RecordAction, keeping the parts this card does not edit. */
function actionFromPanel(state: ActionPanelState, fields: readonly Field[], current?: RecordAction): RecordAction {
  const id = typeof state.values["id"] === "string" && state.values["id"] !== "" ? state.values["id"] : (current?.id ?? "");
  const label = typeof state.values["label"] === "string" ? state.values["label"] : (current?.label ?? "");
  const message = typeof state.values["confirmMessage"] === "string" ? state.values["confirmMessage"].trim() : "";
  const title = typeof state.values["confirmTitle"] === "string" ? state.values["confirmTitle"].trim() : "";
  const confirmLabel = typeof state.values["confirmLabel"] === "string" ? state.values["confirmLabel"].trim() : "";
  const tone = Object.keys(CONFIRM_TONE_LABELS).find((t) => CONFIRM_TONE_LABELS[t as ActionConfirmTone] === state.values["confirmTone"]) as ActionConfirmTone | undefined;
  const subjectField = fields.find((f) => subjectLabel(f) === state.values["confirmSubject"])?.id;
  const confirm: ActionConfirm | undefined = message === "" ? undefined : { message, ...(subjectField !== undefined ? { subjectField } : {}), ...(title !== "" ? { title } : {}), ...(confirmLabel !== "" ? { confirmLabel } : {}), ...(tone !== undefined && tone !== "neutral" ? { tone } : {}) };
  return { id, label, ...(confirm === undefined ? {} : { confirm }), ...(current?.input === undefined ? {} : { input: current.input }), ...(current?.visibleWhen === undefined ? {} : { visibleWhen: current.visibleWhen }) };
}

function panelFromAction(action: RecordAction, fields: readonly Field[]): ActionPanelState {
  return {
    editing: action.id,
    values: {
      id: action.id,
      label: action.label,
      ...(action.confirm?.title !== undefined ? { confirmTitle: action.confirm.title } : {}),
      ...(action.confirm !== undefined ? { confirmMessage: action.confirm.message } : {}),
      ...(action.confirm?.confirmLabel !== undefined ? { confirmLabel: action.confirm.confirmLabel } : {}),
      ...(action.confirm?.tone !== undefined ? { confirmTone: CONFIRM_TONE_LABELS[action.confirm.tone] } : {}),
      ...(action.confirm?.subjectField !== undefined ? { confirmSubject: subjectOf(action.confirm.subjectField, fields) } : {}),
    },
  };
}

const typeChooser: SelectField = {
  id: "type",
  type: "select",
  label: "Field type",
  required: true,
  options: { source: "static", values: FIELD_TYPES.map((t) => FIELD_TYPE_LABELS[t]) },
};

/**
 * Lists an entity's fields and edits them: add a field, change one's label,
 * options or required flag, or remove one no view uses. Ids and types of
 * existing fields are fixed, since saved records depend on them.
 */
export function EntityFieldsEditor(props: EntityFieldsEditorProps): ReactNode {
  return (
    <FollowDocument doc={props.entity} onSave={props.onSave}>
      {(entity, onSave) => <EntityFieldsEditorBody {...props} entity={entity} onSave={onSave} />}
    </FollowDocument>
  );
}

function EntityFieldsEditorBody({ entity, views, registry, entities, viewer, onSave, onChange, onCancel }: EntityFieldsEditorProps): ReactNode {
  const base = useId();
  const { session, setSession, save } = useEditSession(entity, onSave);
  useReportChange(session.current, onChange);
  const [panel, setPanel] = useState<PanelState | undefined>(undefined);
  const [actionPanel, setActionPanel] = useState<ActionPanelState | undefined>(undefined);
  const [inputPanel, setInputPanel] = useState<InputPanelState | undefined>(undefined);
  const [problems, setProblems] = useState<readonly DocumentError[]>([]);
  const { Table, Button, Section, FieldFrame, ErrorSummary } = registry.layout;
  const current = session.current;

  const applyPatch = (next: EditSession<EntityDocument>, onOk?: () => void) => {
    setSession(next);
    setProblems(next.rejected);
    if (next.rejected.length === 0) onOk?.();
  };

  const remove = (field: Field) => {
    const result = removeField(current, field.id, views, entities);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch));
  };

  const applyActionPanel = () => {
    if (!actionPanel) return;
    const editing = actionPanel.editing === undefined ? undefined : (current.actions ?? []).find((a) => a.id === actionPanel.editing);
    const draft = actionFromPanel(actionPanel, current.fields, editing);
    // The label and confirm are what this card edits; on an existing action the id in the panel cannot change.
    const result = editing === undefined ? addAction(current, draft) : updateAction(current, editing.id, { label: draft.label, ...(draft.confirm === undefined ? {} : { confirm: draft.confirm }) });
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch), () => setActionPanel(undefined));
  };

  const removeActionRow = (action: RecordAction) => {
    const result = removeAction(current, action.id, views);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch));
  };

  const moveActionRow = (action: RecordAction, by: number) => {
    const result = moveAction(current, action.id, by);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch));
  };

  const setActionValue = (key: string, value: FieldValue | undefined) => setActionPanel((p) => (p ? { ...p, values: { ...p.values, [key]: value ?? null } } : p));

  const setInputDraft = (draft: ConditionDraft | undefined) => setActionPanel((p) => (p ? { ...p, draft } : p));

  const applyVisibility = () => {
    if (!actionPanel?.editing) return;
    const condition = builtOf(actionPanel.draft);
    const result = setActionVisibleWhen(current, actionPanel.editing, condition);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch));
  };

  const clearVisibility = () => {
    if (!actionPanel?.editing) return;
    const result = setActionVisibleWhen(current, actionPanel.editing, undefined);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch));
  };

  const applyInputPanel = () => {
    if (!inputPanel || !actionPanel?.editing) return;
    if (inputPanel.fallback.kind !== "none" && (inputPanel.fallback.value === undefined || inputPanel.fallback.value === "")) {
      setProblems([{ path: "/actions", code: "required", message: "The default has no value yet.", hint: `Enter one, or choose "No default".` }]);
      return;
    }
    const draft = inputDraft(inputPanel);
    const result = inputPanel.editing === undefined ? addActionInput(current, actionPanel.editing, draft) : updateActionInput(current, actionPanel.editing, inputPanel.editing, draft);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch), () => setInputPanel(undefined));
  };

  const removeInputRow = (fieldId: string) => {
    if (!actionPanel?.editing) return;
    const result = removeActionInput(current, actionPanel.editing, fieldId);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch));
  };

  const inputDraft = (p: InputPanelState): ActionInputField => ({
    ...(fieldFromProperties(p.type, p.values) as ActionInputField),
    ...(p.fallback.kind === "none" ? {} : { default: p.fallback.value as ActionInputDefault }),
  });

  const setInputValue = (key: string, value: FieldValue | undefined) => setInputPanel((p) => (p ? { ...p, values: { ...p.values, [key]: value ?? null } } : p));

  const inputProperty = (field: Field): ReactNode => propertyInput(registry, `${base}-input-prop-${field.id}`, field, inputPanel?.values[field.id] ?? undefined, (v) => setInputValue(field.id, v));

  const actionProperty = (field: Field): ReactNode => propertyInput(registry, `${base}-action-prop-${field.id}`, field, actionPanel?.values[field.id] ?? undefined, (v) => setActionValue(field.id, v));

  const panelBase: readonly Field[] = actionPanel?.editing === undefined ? ACTION_PANEL_PROPERTIES : ACTION_PANEL_PROPERTIES.filter((p) => p.id !== "id");
  const actionPanelFields: readonly Field[] = [...panelBase, subjectPicker(current.fields)];

  const applyPanel = () => {
    if (!panel) return;
    const field = fieldFromProperties(
      panel.type,
      panel.editing ? { ...panel.values, id: panel.editing } : panel.values,
      panel.type === "select" && panel.options !== undefined ? optionValuesFromRows(panel.options) : undefined,
    );
    if (!panel.editing) {
      // Same patch the dry-run above already computed; a rejection is shown
      // in-panel by the draft's ErrorSummary, so no editor-level copy.
      const next = edit(session, addField(current, field));
      setSession(next);
      if (next.rejected.length === 0) setPanel(undefined);
      return;
    }
    const result = updateField(current, field);
    if (!result.ok) setProblems([result.error]);
    else applyPatch(edit(session, result.patch), () => setPanel(undefined));
  };

  /**
   * An open Add-field panel dry-runs against the same patch the "Add field"
   * button applies, so "Save fields" sees a filled panel: it enables on a
   * valid draft (and adds the field before saving), and an invalid draft
   * holds Save disabled while the panel shows the validator's error. Typing
   * never touches the session — the two-step commit stays, it just stops
   * being silent.
   */
  const draft = panel && panel.editing === undefined && Object.values(panel.values).some((v) => v !== undefined && v !== null && v !== "")
    ? fieldFromProperties(panel.type, panel.values, panel.type === "select" && panel.options !== undefined ? optionValuesFromRows(panel.options) : undefined)
    : undefined;
  const draftSession = draft !== undefined ? edit(session, addField(current, draft)) : undefined;
  const draftOk = draftSession !== undefined && draftSession.rejected.length === 0;
  const draftBad = draftSession !== undefined && draftSession.rejected.length > 0;
  const saveFields = () => save(draftOk && draft !== undefined ? edit(session, addField(current, draft)) : session);

  const setValue = (key: string, value: FieldValue | undefined) => setPanel((p) => (p ? { ...p, values: { ...p.values, [key]: value ?? null } } : p));

  const property = (field: Field): ReactNode => {
    const inputId = `${base}-prop-${field.id}`;
    return (
      <FieldFrame key={field.id} inputId={inputId} errorId={`${inputId}-errors`} label={field.label} required={field.required === true} errors={[]}>
        {renderInput(registry, field, panel?.values[field.id] ?? undefined, { inputId, invalid: false }, (v) => setValue(field.id, v))}
      </FieldFrame>
    );
  };

  /** A number's properties, with the unit's source picked from what there is when that is known. */
  const numberProperties = (fields: readonly Field[], properties: readonly Field[]): readonly Field[] => {
    const sources = fields.filter((f) => f.type === "text" || f.type === "select").map((f) => f.id);
    const facts = (viewer?.facts ?? []).filter((f) => f.type === "select").map((f) => f.id);
    const picker = (id: string, values: readonly string[], p: Field): Field => (p.id === id && values.length > 0 ? { id, type: "select", label: p.label, options: { source: "static", values } } : p);
    return properties.map((p) => picker("unitFact", facts, picker("unitField", sources, p)));
  };

  /** The panel's type-specific properties; a reference's target and display become pickers when the entities are known. */
  const propertiesFor = (type: FieldType): readonly Field[] => {
    if (type === "number") return numberProperties(current.fields, FIELD_PROPERTIES.number);
    if (type !== "reference" || !entities || !panel) return FIELD_PROPERTIES[type];
    const targets = [current, ...entities.filter((e) => e.id !== current.id)];
    const chosen = panel.values["entity"];
    const target = typeof chosen === "string" ? targets.find((e) => e.id === chosen) : undefined;
    const labelFields = (target?.fields ?? []).filter((f) => f.type === "text" || f.type === "select").map((f) => f.id);
    const colorFields = (target?.fields ?? []).map((f) => f.id);
    return [
      { id: "entity", type: "select", label: "Target entity", required: true, options: { source: "static", values: targets.map((e) => e.id) } },
      ...(labelFields.length > 0
        ? [{ id: "display", type: "select", label: "Display field (default: the first text field)", options: { source: "static", values: labelFields } } satisfies Field]
        : []),
      // RFC 0008 item 5: a reference can borrow its colour from a field on the record it points at.
      ...(colorFields.length > 0
        ? [{ id: "colorFrom", type: "select", label: "Colour source field on the target (optional)", options: { source: "static", values: colorFields } } satisfies Field]
        : [{ id: "colorFrom", type: "text", label: "Colour source field on the target (optional)" } satisfies Field]),
    ];
  };

  const setOptionRow = (i: number, patch: Partial<OptionRowDraft>) =>
    setPanel((p) => (p && p.options ? { ...p, options: p.options.map((r, j) => (j === i ? { ...r, ...patch } : r)) } : p));
  const optionRowsView =
    panel?.type === "select" ? (
      <div data-yadad-option-rows="">
        <p>Options, in order. A label is what people see; a colour (&quot;#RRGGBB&quot;) is what a coloured view paints. Leave both blank for a plain option.</p>
        {(panel.options ?? []).map((row, i) => (
          <div key={i} data-yadad-option-row={String(i)} style={{ display: "flex", flexWrap: "wrap", gap: "var(--yadad-toolbar-gap, 0.5rem)", alignItems: "flex-end" }}>
            {propertyInput(registry, `${base}-opt-${i}-value`, { id: `opt_${i}_value`, type: "text", label: "Value", required: true }, row.value, (v) => setOptionRow(i, { value: typeof v === "string" ? v : "" }))}
            {propertyInput(registry, `${base}-opt-${i}-label`, { id: `opt_${i}_label`, type: "text", label: "Label (optional)" }, row.label ?? "", (v) => setOptionRow(i, { label: typeof v === "string" ? v : undefined }))}
            {propertyInput(registry, `${base}-opt-${i}-color`, { id: `opt_${i}_color`, type: "text", label: "Colour (optional, #RRGGBB)" }, row.color ?? "", (v) => setOptionRow(i, { color: typeof v === "string" ? v : undefined }))}
            <Button label={`Remove option ${row.value || i + 1}`} type="button" variant="secondary" disabled={false} onPress={() => setPanel((p) => (p && p.options ? { ...p, options: p.options.filter((_, j) => j !== i) } : p))} />
          </div>
        ))}
        <Button label="Add option" type="button" variant="secondary" disabled={false} onPress={() => setPanel((p) => (p === undefined ? p : { ...p, options: [...(p.options ?? []), { value: "" }] }))} />
      </div>
    ) : null;

  const typeInputId = `${base}-type`;
  const panelView = panel && (
    <Section id="field-panel" title={panel.editing ? `Edit "${panel.editing}"` : "Add a field"}>
      {panel.editing ? (
        <p>
          Type: {FIELD_TYPE_LABELS[panel.type]} (fixed: saved records depend on it)
        </p>
      ) : (
        <FieldFrame inputId={typeInputId} errorId={`${typeInputId}-errors`} label={typeChooser.label} required errors={[]}>
          {renderInput(registry, typeChooser, FIELD_TYPE_LABELS[panel.type], { inputId: typeInputId, invalid: false }, (label) => {
            const type = FIELD_TYPES.find((t) => FIELD_TYPE_LABELS[t] === label);
            if (type) setPanel((p) => (p ? { ...p, type } : p));
          })}
        </FieldFrame>
      )}
      {COMMON_PROPERTIES.filter((p) => !(panel.editing && p.id === "id")).map(property)}
      {propertiesFor(panel.type).map(property)}
      {optionRowsView}
      {draftBad && draftSession !== undefined && <ErrorSummary errors={draftSession.rejected} />}
      <Button label={panel.editing ? "Apply changes" : "Add field"} type="button" variant="primary" disabled={false} onPress={applyPanel} />
      <Button label="Close" type="button" variant="secondary" disabled={false} onPress={() => setPanel(undefined)} />
    </Section>
  );

  const actionPanelView = actionPanel && (
    <Section id="action-panel" title={actionPanel.editing ? `Edit action "${actionPanel.editing}"` : "Add an action"}>
      {actionPanel.editing !== undefined && (
        <p>
          Id: {actionPanel.editing} (fixed: views offer actions by id)
        </p>
      )}
      {actionPanelFields.map(actionProperty)}
      {actionPanel.editing !== undefined && (() => {
        const action = (current.actions ?? []).find((a) => a.id === actionPanel.editing);
        if (action === undefined) return null;
        const input = action.input ?? [];
        const inputColumns = ["Label", "Id", "Type", "Required", "Actions"].map((label) => ({ id: `action-input-${label.toLowerCase()}`, headerId: `${base}-action-input-col-${label}`, label, sortable: false }));
        const inputRows = input.map((f) => ({
          id: f.id,
          cells: [
            f.label,
            f.id,
            FIELD_TYPE_LABELS[f.type],
            f.required === true ? "Yes" : "No",
            <span key="actions" style={{ display: "inline-flex", gap: "var(--yadad-toolbar-gap, 0.5rem)" }}>
              <Button label={`Edit ${f.label}`} type="button" variant="secondary" disabled={false} onPress={() => setInputPanel({ editing: f.id, type: f.type, values: propertiesFromField(f), fallback: defaultDraft(f.default) })} />
              <Button label={`Remove ${f.label}`} type="button" variant="secondary" disabled={false} onPress={() => removeInputRow(f.id)} />
            </span>,
          ],
        }));
        return (
          <>
            <Table
              caption={`What "${action.id}" asks for`}
              columns={inputColumns}
              rows={inputRows}
              onSort={() => {}}
              empty="Nothing: the action runs on a plain confirm. Add up to five fields to ask for."
            />
            <Button label="Ask for another field" type="button" variant="secondary" disabled={input.length >= 5} onPress={() => setInputPanel({ type: "text", values: {}, fallback: { kind: "none" } })} />
            <div data-yadad-rule-builder="" style={{ marginBlockStart: "var(--yadad-toolbar-gap, 0.5rem)" }}>
              <ConditionBuilder
                id={`${base}-action-${action.id}-visibleWhen`}
                label="Show only when"
                registry={registry}
                entity={current}
                viewer={viewer}
                draft={actionPanel.draft ?? draftFor(current, action.visibleWhen)}
                onChange={setInputDraft}
                current={action.visibleWhen}
                onReplace={() => setInputDraft(draftFor(current, undefined))}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--yadad-toolbar-gap, 0.5rem)", marginBlockStart: "var(--yadad-toolbar-gap, 0.5rem)" }}>
                <Button
                  label="Apply visibility"
                  type="button"
                  variant="primary"
                  disabled={builtOf(actionPanel.draft) === undefined || JSON.stringify(builtOf(actionPanel.draft)) === JSON.stringify(action.visibleWhen)}
                  onPress={applyVisibility}
                />
                {action.visibleWhen !== undefined && <Button label="Always show" type="button" variant="secondary" disabled={false} onPress={clearVisibility} />}
              </div>
              {action.visibleWhen !== undefined && (
                <p>Shown when {describeCondition(action.visibleWhen, (fieldId) => current.fields.find((f) => f.id === fieldId)?.label ?? fieldId, (factId) => viewer?.facts.find((fc) => fc.id === factId)?.label ?? factId)}.</p>
              )}
            </div>
          </>
        );
      })()}
      {inputPanel && (
        <Section id="action-input-panel" title={inputPanel.editing ? `Edit "${inputPanel.editing}"` : "Ask for a field"}>
          {inputPanel.editing ? (
            <p>
              Type: {FIELD_TYPE_LABELS[inputPanel.type]} (changing it would invalidate what the dialog collects)
            </p>
          ) : (
            propertyInput(registry, `${base}-input-type`, inputTypeChooser, FIELD_TYPE_LABELS[inputPanel.type], (label) => {
              const type = ACTION_INPUT_FIELD_TYPES.find((t) => FIELD_TYPE_LABELS[t] === label);
              if (type !== undefined) setInputPanel((p) => (p ? { ...p, type, fallback: { kind: "none" } } : p));
            })
          )}
          {COMMON_PROPERTIES.filter((p) => !(inputPanel.editing !== undefined && p.id === "id")).map(inputProperty)}
          {(inputPanel.type === "number" ? numberProperties(current.fields, FIELD_PROPERTIES.number) : FIELD_PROPERTIES[inputPanel.type]).map(inputProperty)}
          <ActionDefaultControls field={inputDraft({ ...inputPanel, fallback: { kind: "none" } })} draft={inputPanel.fallback} registry={registry} base={`${base}-input`} onChange={(fallback) => setInputPanel((p) => (p ? { ...p, fallback } : p))} />
          <Button label={inputPanel.editing ? "Apply changes" : "Add field"} type="button" variant="primary" disabled={false} onPress={applyInputPanel} />
          <Button label="Close" type="button" variant="secondary" disabled={false} onPress={() => setInputPanel(undefined)} />
        </Section>
      )}
      <Button label={actionPanel.editing ? "Apply changes" : "Add action"} type="button" variant="primary" disabled={false} onPress={applyActionPanel} />
      <Button label="Close" type="button" variant="secondary" disabled={false} onPress={() => { setActionPanel(undefined); setInputPanel(undefined); }} />
    </Section>
  );

  const columns = ["Label", "Id", "Type", "Required", "Actions"].map((label) => ({ id: label.toLowerCase(), headerId: `${base}-col-${label}`, label, sortable: false }));
  const rows = current.fields.map((field) => ({
    id: field.id,
    cells: [
      field.label,
      field.id,
      FIELD_TYPE_LABELS[field.type],
      field.required === true ? "Yes" : "No",
      <span key="actions" style={{ display: "inline-flex", gap: "var(--yadad-toolbar-gap, 0.5rem)" }}>
        <Button label={`Edit ${field.label}`} type="button" variant="secondary" disabled={false} onPress={() => setPanel({ editing: field.id, type: field.type, values: propertiesFromField(field), ...(field.type === "select" ? { options: optionRowsFromValues(field.options.values) } : {}) })} />
        <Button label={`Remove ${field.label}`} type="button" variant="secondary" disabled={false} onPress={() => remove(field)} />
      </span>,
    ],
  }));

  const actionColumns = ["Label", "Id", "Confirm", "Actions"].map((label) => ({ id: `action-${label.toLowerCase()}`, headerId: `${base}-action-col-${label}`, label, sortable: false }));
  const actionRows = (current.actions ?? []).map((action, i) => ({
    id: action.id,
    cells: [
      action.label,
      action.id,
      action.confirm === undefined ? "Runs on press" : action.confirm.tone === "danger" ? `Danger: ${action.confirm.message}` : action.confirm.message,
      <span key="actions" style={{ display: "inline-flex", flexWrap: "wrap", gap: "var(--yadad-toolbar-gap, 0.5rem)" }}>
        <Button label={`Edit ${action.label}`} type="button" variant="secondary" disabled={false} onPress={() => setActionPanel(panelFromAction(action, current.fields))} />
        <Button label={`Move ${action.label} up`} type="button" variant="secondary" disabled={i === 0} onPress={() => moveActionRow(action, -1)} />
        <Button label={`Move ${action.label} down`} type="button" variant="secondary" disabled={i === (current.actions ?? []).length - 1} onPress={() => moveActionRow(action, 1)} />
        <Button label={`Remove ${action.label}`} type="button" variant="secondary" disabled={false} onPress={() => removeActionRow(action)} />
      </span>,
    ],
  }));

  return (
    <div data-yadad-entity-editor={entity.id}>
      <div data-yadad-editor-toolbar="" style={{ display: "flex", flexWrap: "wrap", gap: "var(--yadad-toolbar-gap, 0.5rem)", marginBlockEnd: "var(--yadad-toolbar-gap, 0.5rem)" }}>
        <Button label="New field" type="button" variant="secondary" disabled={false} onPress={() => setPanel({ type: "text", values: {} })} />
        <Button label="New action" type="button" variant="secondary" disabled={false} onPress={() => setActionPanel({ values: {} })} />
        <Button label="Undo" type="button" variant="secondary" disabled={session.applied.length === 0} onPress={() => setSession(undo(session))} />
        <Button label="Redo" type="button" variant="secondary" disabled={session.undone.length === 0} onPress={() => setSession(redo(session))} />
        <Button label="Save fields" type="button" variant="primary" disabled={!isDirty(session) && !draftOk} onPress={saveFields} />
        <Button label="Cancel" type="button" variant="secondary" disabled={false} onPress={onCancel} />
      </div>
      {problems.length > 0 && <ErrorSummary errors={problems} />}
      {warningList(current)}
      {panelView}
      {actionPanelView}
      <Table caption={`Fields of ${entity.id}`} columns={columns} rows={rows} onSort={() => {}} empty="No fields yet." />
      <Table caption={`Actions of ${entity.id}`} columns={actionColumns} rows={actionRows} onSort={() => {}} empty="No actions yet. An action is a command the server runs on a record, offered by a view's recordActions." />
    </div>
  );
}
