import { Component, inject } from '@angular/core';
import { FormField } from '@angular/forms/signals';
import { NgIcon } from '@ng-icons/core';
import { KataChangesScreen } from '@satish-krishna/kata-runner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmCode, HlmH1, HlmMuted, HlmSmall } from '@spartan-ng/helm/typography';
import { ChangesPageViewModel } from './changes-page.view-model';

/**
 * Hoshin SDLC module root (`/changes` and `/changes/<repoId>`): starts by letting the user clone a Git repository
 * URL into `<dataDir>/repos/` (or open an already-cloned repo), then mounts `KataChangesScreen` directly on it.
 */
@Component({
  selector: 'app-changes-page',
  imports: [
    FormField,
    NgIcon,
    KataChangesScreen,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmFieldImports,
    HlmIconImports,
    HlmInputImports,
    HlmSeparatorImports,
    HlmCode,
    HlmH1,
    HlmMuted,
    HlmSmall,
  ],
  providers: [ChangesPageViewModel],
  templateUrl: './changes-page.html',
  styleUrl: './changes-page.css',
})
export class ChangesPage {
  protected readonly vm = inject(ChangesPageViewModel);
}
