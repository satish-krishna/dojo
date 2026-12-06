import { Component, inject } from '@angular/core';
import { FormField } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideGitPullRequestArrow, lucideRefreshCw } from '@ng-icons/lucide';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import {
  HlmCard,
  HlmCardContent,
  HlmCardDescription,
  HlmCardFooter,
  HlmCardHeader,
  HlmCardTitle,
} from '@spartan-ng/helm/card';
import {
  HlmField,
  HlmFieldDescription,
  HlmFieldError,
  HlmFieldLabel,
} from '@spartan-ng/helm/field';
import { HlmIcon } from '@spartan-ng/helm/icon';
import { HlmInput } from '@spartan-ng/helm/input';
import {
  HlmTable,
  HlmTableContainer,
  HlmTBody,
  HlmTd,
  HlmTh,
  HlmTHead,
  HlmTr,
} from '@spartan-ng/helm/table';
import { HlmCode, HlmMuted, HlmSmall } from '@spartan-ng/helm/typography';
import { CatalogUpstreamViewModel } from './catalog-upstream.view-model';

/**
 * The catalog's upstream card on the agent list: where the catalog is pulled from, what differs there, and the pull
 * that files one Gate proposal per difference. It never writes the catalog; each change still waits for a decision.
 */
@Component({
  selector: 'app-catalog-upstream',
  imports: [
    FormField,
    NgIcon,
    HlmBadge,
    HlmButton,
    HlmCard,
    HlmCardContent,
    HlmCardDescription,
    HlmCardFooter,
    HlmCardHeader,
    HlmCardTitle,
    HlmField,
    HlmFieldDescription,
    HlmFieldError,
    HlmFieldLabel,
    HlmIcon,
    HlmInput,
    HlmTable,
    HlmTableContainer,
    HlmTBody,
    HlmTd,
    HlmTh,
    HlmTHead,
    HlmTr,
    HlmCode,
    HlmMuted,
    HlmSmall,
  ],
  providers: [
    CatalogUpstreamViewModel,
    provideIcons({ lucideGitPullRequestArrow, lucideRefreshCw }),
  ],
  templateUrl: './catalog-upstream.html',
  styleUrl: './catalog-upstream.css',
})
export class CatalogUpstream {
  protected readonly vm = inject(CatalogUpstreamViewModel);
}
