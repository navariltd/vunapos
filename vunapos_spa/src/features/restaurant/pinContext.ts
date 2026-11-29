import { createContext, useContext } from "react";

export type PinIdentity = {
  name: string;
  displayName: string;
  token: string;
  expiresAt: number;
};
export type RestaurantPinControl = {
  identity: PinIdentity | null;
  credentials: () => { salesperson?: string; salesperson_token?: string };
  completed: () => void;
  failed: (error: unknown) => void;
  lock: () => void;
};
export const RestaurantPinContext = createContext<RestaurantPinControl>({
  identity: null,
  credentials: () => ({}),
  completed: () => {},
  failed: () => {},
  lock: () => {},
});
export const useRestaurantPin = () => useContext(RestaurantPinContext);
