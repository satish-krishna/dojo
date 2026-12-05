import { Component, inject } from '@angular/core';
import { FormField } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideBan,
  lucideCheck,
  lucideInfo,
  lucideRefreshCw,
  lucideRotateCcw,
  lucideUndo2,
} from '@ng-icons/lucide';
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
import { MarkdownDoc } from '../../../shared/markdown/markdown-doc/markdown-doc';
import { GateInboxViewModel } from './gate-inbox.view-model';

/**
 * The Gate inbox: every proposal a module sent through `DOJO_GATED_SAVE`, one proposal's preview, evidence, revisions
 * and audit trail, and the decision form (approve, send back, reject, reopen, retry a failed change). It updates live
 * from `gate.*` events. Approving here never applies a change by itself: the host records the decision and then
 * delivers the change to the module that owns it.
 */
@Component({
  selector: 'app-gate-inbox',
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
    MarkdownDoc,
  ],
  providers: [
    GateInboxViewModel,
    provideIcons({
      lucideArrowLeft,
      lucideBan,
      lucideCheck,
      lucideInfo,
      lucideRefreshCw,
      lucideRotateCcw,
      lucideUndo2,
    }),
  ],
  templateUrl: './gate-inbox.html',
  styleUrl: './gate-inbox.css',
})
export class GateInbox {
  protected readonly vm = inject(GateInboxViewModel);
}
