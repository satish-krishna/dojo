import { NgComponentOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon } from '@ng-icons/core';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmH1, HlmMuted, HlmSmall } from '@spartan-ng/helm/typography';
import { StatusTicker } from '../shared/status-ticker';
import { ModuleIcon } from '../ui/module-icon/module-icon';
import { ModulePageViewModel } from './module-page.view-model';

/** One module's page in the console. Built-in modules load lazily from `BUILT_IN_MODULES`; modules without an active screen render a white-labelled Coming soon view. */
@Component({
  selector: 'app-module-page',
  imports: [
    NgComponentOutlet,
    RouterLink,
    NgIcon,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmIconImports,
    HlmSeparatorImports,
    HlmH1,
    HlmMuted,
    HlmSmall,
    ModuleIcon,
    StatusTicker,
  ],
  providers: [ModulePageViewModel],
  templateUrl: './module-page.html',
  styleUrl: './module-page.css',
})
export class ModulePage {
  protected readonly vm = inject(ModulePageViewModel);
}
