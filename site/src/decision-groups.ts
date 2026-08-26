/**
 * Editorial decision groups: which cards deliberate together.
 * Membership is curated (computed clustering collapses through hub entities);
 * everything else about a group is derived from data at runtime.
 * Shared by the ledger board and the decision-map view.
 */
export interface DecisionGroup {
  id: string;
  label: string;
  platforms: string[];
  cards: string[];
}

export const DECISION_GROUPS: DecisionGroup[] = [
  {
    id: "money", label: "Money & Giving", platforms: ["Salesforce", "Power BI"],
    cards: ["CON-003", "CON-007", "CON-008", "CON-010", "CON-013", "CON-014", "CON-018", "FLD-001", "FLD-004", "FLD-012", "FLD-013"],
  },
  {
    id: "field", label: "Programs & Field Data", platforms: ["Salesforce", "TaroWorks → mWater"],
    cards: ["CON-002", "CON-004", "CON-006", "CON-009", "CON-011", "CON-016", "FLD-003"],
  },
  {
    id: "people", label: "People & Identity", platforms: ["Salesforce", "myWater", "Power BI"],
    cards: ["CON-001", "CON-012", "CON-017", "FLD-010", "FLD-011"],
  },
  {
    id: "geo", label: "Geography", platforms: ["Salesforce", "Power BI"],
    cards: ["CON-005"],
  },
  {
    id: "metrics", label: "Metrics & Fiscal", platforms: ["Power BI"],
    cards: ["MET-001", "MET-002", "MET-003", "MET-004", "MET-005", "MET-006"],
  },
  {
    id: "hygiene", label: "Hygiene & Conventions", platforms: ["Salesforce"],
    cards: ["FLD-002", "FLD-005", "FLD-006", "FLD-007", "FLD-008", "FLD-009"],
  },
  {
    id: "trips", label: "Trips & Events", platforms: ["Salesforce"],
    cards: ["CON-015"],
  },
  {
    id: "settled", label: "Standing decisions", platforms: ["Salesforce"],
    cards: ["CON-000"],
  },
];

export function groupOf(cardId: string): DecisionGroup | undefined {
  return DECISION_GROUPS.find((g) => g.cards.includes(cardId));
}
