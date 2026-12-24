import type { AuthMeResponse } from '@whrep/api-client';

export type AppShellGateState = 'loading' | 'unauthenticated' | 'wrong_surface' | 'ready';

export function resolveAppShellGate(
  isLoading: boolean,
  me: AuthMeResponse | null,
  expectedUserType: 'staff' | 'customer',
): AppShellGateState {
  if (isLoading) return 'loading';
  if (!me) return 'unauthenticated';
  if (me.user.user_type !== expectedUserType) return 'wrong_surface';
  return 'ready';
}