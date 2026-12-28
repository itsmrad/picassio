import { ProviderKeys } from "./provider-keys.tsx";
import { Spending } from "./spending.tsx";

/** The parts of Settings about AI models: whose key pays, and how much. */
export const moneySections = [
  { id: "your-keys", label: "Your keys", Section: ProviderKeys },
  { id: "spending", label: "Spending", Section: Spending },
];
