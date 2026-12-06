import { Component, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideInfo } from '@ng-icons/lucide';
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
import { HlmIcon } from '@spartan-ng/helm/icon';
import { HlmSeparator } from '@spartan-ng/helm/separator';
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
import { CatalogPageViewModel } from './catalog-page.view-model';

/**
 * The agent catalog: every agent the host knows with where its admission stands, and one agent's page, which shows what
 * it is made of (skills, and MCP servers with the tools this agent may call), the change it waits on, and its history
 * of Gate items. It only reads: admitting, updating and retiring an agent all go through the Gate.
 */
@Component({
  selector: 'app-catalog-page',
  imports: [
    NgIcon,
    HlmBadge,
    HlmButton,
    HlmCard,
    HlmCardContent,
    HlmCardDescription,
    HlmCardFooter,
    HlmCardHeader,
    HlmCardTitle,
    HlmIcon,
    HlmSeparator,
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
  providers: [CatalogPageViewModel, provideIcons({ lucideArrowLeft, lucideInfo })],
  templateUrl: './catalog-page.html',
  styleUrl: './catalog-page.css',
})
export class CatalogPage {
  protected readonly vm = inject(CatalogPageViewModel);
}
