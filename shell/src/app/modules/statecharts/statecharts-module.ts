import type { EnvironmentInjector } from '@angular/core';
import { mountShokuninScreen, type ShokuninScreenMount } from '../../shared/shokunin/dojo-shokunin-host';

export function loadStatechartsModule(parentInjector: EnvironmentInjector): Promise<ShokuninScreenMount> {
  return mountShokuninScreen('statecharts', parentInjector);
}
