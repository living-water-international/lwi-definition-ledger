/**
 * Pluggable ruling submit adapter. The app never knows how a ruling
 * travels — swapping hosting or write path must not touch app code.
 * Round one: Microsoft Forms with the card ID passed via URL parameter.
 */
export type AdapterKind = "forms-url" | "mailto" | "post";

export interface RulingTarget {
  kind: AdapterKind;
  /** forms-url: the Form's share URL. mailto: an address. post: an endpoint. */
  base: string;
}

/** Placeholder until the round-one Form exists. */
export const TARGET: RulingTarget = {
  kind: "mailto",
  base: "dducharme@water.cc",
};

export function rulingUrl(target: RulingTarget, cardId: string): string {
  switch (target.kind) {
    case "forms-url":
      // MS Forms prefill: append the card-id question's parameter.
      return `${target.base}&${new URLSearchParams({ "q1": cardId })}`;
    case "mailto":
      return `mailto:${target.base}?${new URLSearchParams({
        subject: `Ruling: ${cardId}`,
        body: `Card: ${cardId}\nTeam:\nRuling (Accept/Amend/Reject/Escalate):\nRationale (required on Reject/Amend):`,
      }).toString().replace(/\+/g, "%20")}`;
    case "post":
      return target.base;
  }
}
