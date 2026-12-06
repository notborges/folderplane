import { createContext, useContext } from "react";
import type { AccountContext, Session, User } from "./api";

export interface AccountActions extends AccountContext {
  session: Session & { user: User };
  openAccount: () => void;
  openAdmin: () => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

export const Account = createContext<AccountActions | null>(null);

export function useAccount(): AccountActions {
  const account = useContext(Account);
  if (!account) throw new Error("The account provider is missing.");
  return account;
}
