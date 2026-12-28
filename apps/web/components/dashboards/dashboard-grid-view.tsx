'use client';

import type { Dashboard } from '@novacrm/shared';
import type { CSSProperties } from 'react';
import { GRID_GAP, GRID_ROW } from '@/lib/dashboard-grid';
import { ComponentCard } from './component-card';
import type { ComponentState } from './use-dashboard-results';

/**
 * The components in their places; one below the other when the space is
 * narrow (a phone, or the left column of the home page).
 */
export function DashboardGridView({
  dashboard,
  states,
}: {
  dashboard: Dashboard;
  states: Record<string, ComponentState>;
}) {
  return (
    <div className="@container" data-testid="dashboard-grid">
      <div
        className="grid grid-cols-1 @2xl:auto-rows-(--row) @2xl:grid-cols-12"
        style={{ gap: GRID_GAP, '--row': `${GRID_ROW}px` } as CSSProperties}
      >
        {dashboard.components.map((c) => (
          <div
            key={c.id}
            className="min-w-0 @2xl:[grid-area:var(--area)]"
            style={
              {
                '--area': `${c.y + 1} / ${c.x + 1} / span ${c.h} / span ${c.w}`,
              } as CSSProperties
            }
          >
            <ComponentCard component={c} state={states[c.id]} />
          </div>
        ))}
      </div>
    </div>
  );
}
