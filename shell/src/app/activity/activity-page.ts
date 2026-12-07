import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown } from '@ng-icons/lucide';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmLabelImports } from '@spartan-ng/helm/label';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { HlmCode, HlmH1, HlmMuted, HlmSmall } from '@spartan-ng/helm/typography';
import { ActivityPageViewModel } from './activity-page.view-model';

/** Dedicated `/activity` route displaying in-session OpenTelemetry user activity across all modules. */
@Component({
  selector: 'app-activity-page',
  imports: [
    RouterLink,
    NgIcon,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmIconImports,
    HlmInputImports,
    HlmLabelImports,
    HlmSelectImports,
    HlmTableImports,
    HlmCode,
    HlmH1,
    HlmMuted,
    HlmSmall,
  ],
  providers: [ActivityPageViewModel, provideIcons({ lucideChevronDown })],
  templateUrl: './activity-page.html',
  styleUrl: './activity-page.css',
})
export class ActivityPage {
  protected readonly vm = inject(ActivityPageViewModel);
}
