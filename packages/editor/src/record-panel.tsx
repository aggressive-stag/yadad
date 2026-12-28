// RFC 0013 item 4: which record a form edits, chosen among its reference params for its own entity.

import type { EntityDocument, FormView, Registry } from "@yadad/core";
import type { ReactNode } from "react";
import type { EditorResult } from "./save-result.js";
import { asText, choiceField, propertyInput, toolbarStyle } from "./ui.js";
import { setFormRecord } from "./views.js";

export interface RecordPanelProps {
  readonly view: FormView;
  readonly entity: EntityDocument;
  readonly registry: Registry<ReactNode>;
  readonly run: (result: EditorResult, onOk?: () => void) => boolean;
  readonly announce: (message: string) => void;
  readonly base: string;
}

const NONE = "None: the form creates records";

export function RecordPanel({ view, entity, registry, run, announce, base }: RecordPanelProps): ReactNode {
  const { Section } = registry.layout;
  const choices = (view.params ?? []).filter((p) => p.type === "reference" && p.entity === entity.id);
  const picked = choices.find((p) => p.id === view.record?.param);
  const nameOf = (p: { readonly id: string; readonly label: string }): string => `${p.label} (${p.id})`;
  const current = view.record === undefined ? NONE : picked ? nameOf(picked) : view.record.param;
  return (
    <Section id={`${base}-record`} title="Edit one record">
      {choices.length === 0 && view.record === undefined ? (
        <p>To edit one known record here, add a param of type "A record" for {entity.id}.</p>
      ) : (
        <div data-yadad-editor-toolbar="" style={toolbarStyle}>
          <p>The form edits the record this param names. While an optional param is unset it creates.</p>
          {propertyInput(registry, `${base}-record-param`, choiceField("record_param", "Record to edit", [NONE, ...choices.map(nameOf)]), current, (v) => {
            const next = choices.find((p) => nameOf(p) === asText(v));
            if (next === undefined && asText(v) !== NONE) return;
            run(setFormRecord(view, next?.id), () => announce(next ? `The form edits the record ${next.label} names.` : "The form creates records again."));
          })}
        </div>
      )}
    </Section>
  );
}
