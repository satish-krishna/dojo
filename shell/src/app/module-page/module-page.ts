import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon } from '@ng-icons/core';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmH1, HlmMuted, HlmSmall } from '@spartan-ng/helm/typography';
import { KnowledgeWorkspace } from '../knowledge/knowledge-workspace/knowledge-workspace';
import { ModuleIcon } from '../ui/module-icon/module-icon';
import { ModulePageViewModel } from './module-page.view-model';

/** One module's page in the console. Until a module is plugged in, it shows the module's frame and an empty state. */
@Component({
  selector: 'app-module-page',
  imports: [
    RouterLink,
    NgIcon,
    HlmButtonImports,
    HlmCardImports,
    HlmIconImports,
    HlmH1,
    HlmMuted,
    HlmSmall,
    KnowledgeWorkspace,
    ModuleIcon,
  ],
  providers: [ModulePageViewModel],
  templateUrl: './module-page.html',
  styleUrl: './module-page.css',
})
export class ModulePage {
  protected readonly vm = inject(ModulePageViewModel);
}
