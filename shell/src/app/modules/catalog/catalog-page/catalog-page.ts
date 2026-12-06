import { Component, inject } from '@angular/core';
import { FormField } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideCheck, lucideInfo, lucidePlus, lucideSend } from '@ng-icons/lucide';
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
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { HlmCode, HlmMuted, HlmSmall } from '@spartan-ng/helm/typography';
import { CatalogUpstream } from '../catalog-upstream/catalog-upstream';
import { CatalogPageViewModel } from './catalog-page.view-model';

/**
 * The agent catalog: every agent the host knows with where its admission stands, and one agent's page, which shows what
 * it is made of (skills, and MCP servers with the tools this agent may call), the change it waits on, and its history
 * of Gate items and upstream pulls. Proposing an admission, an update or a retirement files a Gate item, which changes the
 * catalog when the person approves it there; the upstream card pulls changes from the trusted catalog repository.
 */
@Component({
  selector: 'app-catalog-page',
  imports: [
    CatalogUpstream,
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
    HlmSeparator,
    HlmTable,
    HlmTableContainer,
    HlmTBody,
    HlmTd,
    HlmTh,
    HlmTHead,
    HlmTr,
    HlmTextarea,
    HlmCode,
    HlmMuted,
    HlmSmall,
  ],
  providers: [
    CatalogPageViewModel,
    provideIcons({ lucideArrowLeft, lucideCheck, lucideInfo, lucidePlus, lucideSend }),
  ],
  templateUrl: './catalog-page.html',
  styleUrl: './catalog-page.css',
})
export class CatalogPage {
  protected readonly vm = inject(CatalogPageViewModel);
}
