import type { EnvironmentInjector } from '@angular/core';
import { mountShokuninScreen, type ShokuninScreenMount } from '../../shared/shokunin/dojo-shokunin-host';

export function loadWorkflowsModule(parentInjector: EnvironmentInjector): Promise<ShokuninScreenMount> {
  return mountShokuninScreen('workflows', parentInjector);
}
