import type { FieldValue } from "@yadad/core";

/** Empty as the records protocol has it: absent, null, blank text, or a tags list with nothing in it. Internal. */
export const isEmptyValue = (v: FieldValue | undefined): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
