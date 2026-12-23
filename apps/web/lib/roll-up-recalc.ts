import type { RollUpRecalcState } from '@novacrm/shared';

/** How often the field page asks for the state while a recalculation runs. */
export const ROLL_UP_POLL_MS = 2_000;

/** Whether the background recalculation is still queued or running (再計算中). */
export function isRecalculating(state: RollUpRecalcState | undefined): boolean {
  return state?.status === 'pending' || state?.status === 'running';
}
