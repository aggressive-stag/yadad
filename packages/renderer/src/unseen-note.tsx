import type { ReactNode } from "react";

/**
 * Said over a restored draft whose save would replace values the person has not seen (card 110u): what the
 * record holds now, beside what was typed. `sure` fields were changed by someone else; `unsure` ones differ
 * and it cannot be told why (a draft that kept no earlier values).
 */
export function UnseenNote<T>({ id, of, sure, unsure, show }: { readonly id: string; readonly of: "form" | "table"; readonly sure: readonly T[]; readonly unsure: readonly T[]; readonly show: (fields: readonly T[]) => ReactNode }): ReactNode {
  return (
    <div role="status" {...{ [`data-yadad-${of}-unseen`]: of === "form" ? id : "" }}>
      {sure.length > 0 && <p>Someone else changed this since you typed: {show(sure)}. Load the latest version before saving over it.</p>}
      {unsure.length > 0 && <p>The record was changed since you typed, and it cannot be told whether these fields were: {show(unsure)}. Load the latest version before saving over them.</p>}
    </div>
  );
}
