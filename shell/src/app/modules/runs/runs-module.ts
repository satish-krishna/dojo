import type { EnvironmentInjector } from '@angular/core';
import { mountShokuninScreen, type ShokuninScreenMount } from '../../shared/shokunin/dojo-shokunin-host';

export function loadRunsModule(parentInjector: EnvironmentInjector): Promise<ShokuninScreenMount> {
  return mountShokuninScreen('runs', parentInjector);
}
