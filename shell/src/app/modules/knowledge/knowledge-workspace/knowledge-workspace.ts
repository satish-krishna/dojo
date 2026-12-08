import { Component, inject } from '@angular/core';
import { FormField } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideAlertTriangle,
  lucideBookOpen,
  lucideCheck,
  lucideCheckCircle2,
  lucideCloudDownload,
  lucideCode2,
  lucideCopy,
  lucideDownload,
  lucideExternalLink,
  lucideFileCheck,
  lucideFilePlus,
  lucideFileText,
  lucideGitPullRequest,
  lucideImage,
  lucideLayers,
  lucideLink2,
  lucideMaximize2,
  lucideMinimize2,
  lucidePlus,
  lucideRefreshCw,
  lucideSearch,
  lucideSlidersHorizontal,
  lucideSparkles,
  lucideTerminal,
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
  HlmDialog,
  HlmDialogContent,
  HlmDialogDescription,
  HlmDialogFooter,
  HlmDialogHeader,
  HlmDialogPortal,
  HlmDialogTitle,
  HlmDialogTrigger,
} from '@spartan-ng/helm/dialog';
import { HlmField, HlmFieldDescription, HlmFieldError, HlmFieldLabel } from '@spartan-ng/helm/field';
import { HlmIcon } from '@spartan-ng/helm/icon';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSeparator } from '@spartan-ng/helm/separator';
import {
  HlmSheet,
  HlmSheetContent,
  HlmSheetDescription,
  HlmSheetFooter,
  HlmSheetHeader,
  HlmSheetPortal,
  HlmSheetTitle,
  HlmSheetTrigger,
} from '@spartan-ng/helm/sheet';
import { HlmTable, HlmTableContainer, HlmTBody, HlmTd, HlmTh, HlmTHead, HlmTr } from '@spartan-ng/helm/table';
import { HlmTabs, HlmTabsContent, HlmTabsList, HlmTabsTrigger } from '@spartan-ng/helm/tabs';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { HlmCode, HlmH3, HlmMuted, HlmSmall } from '@spartan-ng/helm/typography';
import { StatusTicker } from '../../../shared/status-ticker';
import { ModuleIcon } from '../../../ui/module-icon/module-icon';
import { MarkdownDoc } from '../../../shared/markdown/markdown-doc/markdown-doc';
import { MermaidDiagram } from '../../../shared/markdown/mermaid-diagram/mermaid-diagram';
import { KnowledgeWorkspaceViewModel } from './knowledge-workspace.view-model';

/**
 * Multi-system Knowledge Base module UI: compact single-strip workspace header, default in-app
 * Markdown context docs & Mermaid diagrams reader with Focus view, systems & screenshots browser,
 * interactive cross-system landscape, rendered KB articles, and Actions sheet.
 */
@Component({
  selector: 'app-knowledge-workspace',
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
    HlmDialog,
    HlmDialogContent,
    HlmDialogDescription,
    HlmDialogFooter,
    HlmDialogHeader,
    HlmDialogPortal,
    HlmDialogTitle,
    HlmDialogTrigger,
    HlmField,
    HlmFieldDescription,
    HlmFieldError,
    HlmFieldLabel,
    HlmIcon,
    HlmInput,
    HlmSelectImports,
    HlmSeparator,
    HlmSheet,
    HlmSheetContent,
    HlmSheetDescription,
    HlmSheetFooter,
    HlmSheetHeader,
    HlmSheetPortal,
    HlmSheetTitle,
    HlmSheetTrigger,
    HlmTable,
    HlmTableContainer,
    HlmTBody,
    HlmTd,
    HlmTh,
    HlmTHead,
    HlmTr,
    HlmTabs,
    HlmTabsContent,
    HlmTabsList,
    HlmTabsTrigger,
    HlmTextarea,
    HlmCode,
    HlmH3,
    HlmMuted,
    HlmSmall,
    ModuleIcon,
    StatusTicker,
    MarkdownDoc,
    MermaidDiagram,
  ],
  providers: [
    KnowledgeWorkspaceViewModel,
    provideIcons({
      lucideAlertTriangle,
      lucideBookOpen,
      lucideCheck,
      lucideCheckCircle2,
      lucideCloudDownload,
      lucideCode2,
      lucideCopy,
      lucideDownload,
      lucideExternalLink,
      lucideFileCheck,
      lucideFilePlus,
      lucideFileText,
      lucideGitPullRequest,
      lucideImage,
      lucideLayers,
      lucideLink2,
      lucideMaximize2,
      lucideMinimize2,
      lucidePlus,
      lucideRefreshCw,
      lucideSearch,
      lucideSlidersHorizontal,
      lucideSparkles,
      lucideTerminal,
    }),
  ],
  host: {
    '(document:keydown.escape)': 'vm.exitFocusMode()',
  },
  templateUrl: './knowledge-workspace.html',
  styleUrl: './knowledge-workspace.css',
})
export class KnowledgeWorkspace {
  protected readonly vm = inject(KnowledgeWorkspaceViewModel);
}
