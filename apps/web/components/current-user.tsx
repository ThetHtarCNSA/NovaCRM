'use client';

import type { AuthMe } from '@novacrm/shared';
import { createContext, type ReactNode, useContext } from 'react';

type CurrentUser = AuthMe['user'] & {
  /** 「活動の編集」 of the profile: may create ToDos and events. */
  editActivities: boolean;
};

const CurrentUserContext = createContext<CurrentUser | null>(null);

/** Gives client components the signed-in user (e.g. the owner of a new record). */
export function CurrentUserProvider({
  user,
  children,
}: {
  user: CurrentUser;
  children: ReactNode;
}) {
  return <CurrentUserContext.Provider value={user}>{children}</CurrentUserContext.Provider>;
}

export function useCurrentUser(): CurrentUser | null {
  return useContext(CurrentUserContext);
}
