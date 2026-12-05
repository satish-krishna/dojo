import type { EnvironmentInjector } from '@angular/core';
import { mountShokuninScreen, type ShokuninScreenMount } from '../../shared/shokunin/dojo-shokunin-host';

export function loadEntitiesModule(parentInjector: EnvironmentInjector): Promise<ShokuninScreenMount> {
  return mountShokuninScreen('entities', parentInjector);
}
