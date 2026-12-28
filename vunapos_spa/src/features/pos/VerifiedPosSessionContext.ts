import { createContext } from "react";

import type { POSSessionDTO } from "./types";

// Provided by the opening gate after its existing server session check.
export const VerifiedPosSessionContext = createContext<POSSessionDTO | undefined>(undefined);
