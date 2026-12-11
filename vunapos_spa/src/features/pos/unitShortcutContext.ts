import { createContext } from "react";

export type UnitShortcut = "F5" | "F6" | "Disabled";
export const UnitShortcutContext = createContext<UnitShortcut>("Disabled");
