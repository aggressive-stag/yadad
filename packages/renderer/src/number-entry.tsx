import { jsonPointer } from "@yadad/core";
import type { DocumentError, Field, NumberField, NumberFieldFormat, Registry } from "@yadad/core";
import { numberInputText, parseNumberText } from "@yadad/runtime";
import { useState } from "react";
import type { ReactNode } from "react";
import type { CommonInputProps } from "./fields.js";

/** A number field with a `format` (RFC 0013 item 7). */
export type FormattedNumberField = NumberField & { readonly format: NumberFieldFormat };

export const isFormattedNumber = (field: Field): field is FormattedNumberField => field.type === "number" && field.format !== undefined;

/** How the caller shows a problem with the text: its FieldFrame, or a line under the input. */
export interface NumberFrame {
  /** The id of the element that will hold the message, for aria-describedby. */
  readonly errorId: string;
  readonly frame: (input: ReactNode, problem: DocumentError | undefined) => ReactNode;
}

function textError(field: Field, message: string): DocumentError {
  return { path: jsonPointer([field.id]), code: "type", message: `"${field.label}": ${message}`, hint: "Nothing is saved until this can be read." };
}

/**
 * Text that could not be read is held where the number would be, as a string: it survives in the form state
 * and the draft, and no save takes it, as a string is never a valid number. This says what is wrong with it,
 * in place of the record validator's "must be a number". `under` is where the values sit in the error paths.
 */
export function numberTextErrors(fields: readonly Field[], values: Readonly<Record<string, unknown>>, errors: readonly DocumentError[], locale: string | undefined, under: readonly string[] = []): readonly DocumentError[] {
  return errors.map((error) => {
    const field = fields.find((f) => error.path === jsonPointer([...under, f.id]));
    if (!field || !isFormattedNumber(field)) return error;
    const held = values[field.id];
    if (typeof held !== "string") return error;
    const read = parseNumberText(held, field.format, locale);
    return read.ok ? error : { ...textError(field, read.message), path: error.path };
  });
}

/**
 * The input of a formatted number. It passes the component `text` and `onText`, reads what is typed, and hands
 * on a number, nothing (an empty box), or the text itself when it cannot be read. What was typed stays in
 * the box as typed until focus leaves; half-typed text is not reported while the person is still in it.
 */
export function NumberEntry({ registry, field, value, common, onChange, locale, frame, increment }: {
  readonly registry: Registry<ReactNode>;
  readonly field: FormattedNumberField;
  /** The number, or the refused text. */
  readonly value: number | string | undefined;
  readonly common: CommonInputProps;
  readonly onChange: (value: number | string | undefined) => void;
  readonly locale?: string | undefined;
  readonly frame?: NumberFrame | undefined;
  /** How far the stepper buttons move (RFC 0013 item 17). */
  readonly increment?: number;
}): ReactNode {
  const [typed, setTyped] = useState<{ readonly text: string; readonly value: number | undefined }>();
  const [left, setLeft] = useState(false);
  const refused = typeof value === "string" ? value : undefined;
  const number = typeof value === "number" ? value : undefined;
  const text = refused ?? (typed !== undefined && Object.is(typed.value, number) ? typed.text : number === undefined ? "" : numberInputText(number, field.format, locale));
  const read = refused === undefined ? undefined : parseNumberText(refused, field.format, locale);
  const problem = read !== undefined && !read.ok && (left || !read.partial) ? textError(field, read.message) : undefined;

  const { Input } = registry.fields.number;
  const input = (
    <div
      data-yadad-number-text={field.id}
      style={{ display: "contents" }}
      onBlur={(event) => {
        // Moving to a stepper button of the same control is not leaving it.
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setTyped(undefined);
        // Not on the way to a button: a message appearing now would move it from under the press. Save says it.
        if (!(event.relatedTarget instanceof HTMLButtonElement)) setLeft(true);
      }}
    >
      <Input
        {...common}
        {...(problem !== undefined ? { invalid: true, ...(common.describedBy === undefined && frame !== undefined ? { describedBy: frame.errorId } : {}) } : {})}
        {...(increment === undefined ? {} : { increment })}
        field={field}
        value={number}
        text={text}
        onText={(next) => {
          const result = parseNumberText(next, field.format, locale);
          setLeft(false);
          setTyped(result.ok ? { text: next, value: result.value } : undefined);
          onChange(result.ok ? result.value : next);
        }}
        onChange={(next) => {
          setTyped(undefined);
          onChange(next);
        }}
      />
    </div>
  );
  return frame === undefined ? input : frame.frame(input, problem);
}
