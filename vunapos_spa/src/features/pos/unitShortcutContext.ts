import { createContext } from "react";

type UnitShortcut = "F6" | "Disabled";
export const UnitShortcutContext = createContext<UnitShortcut>("Disabled");
