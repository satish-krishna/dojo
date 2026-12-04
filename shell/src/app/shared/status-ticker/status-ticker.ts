import { Component, inject, input } from '@angular/core';
import { DOJO_MESSAGE_CATEGORIES, type DojoMessageCategory } from '@satish-krishna/dojo-shell-contract';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmCode, HlmMuted } from '@spartan-ng/helm/typography';
import { StatusTickerViewModel } from './status-ticker.view-model';

/**
 * Shared rotating geeky status/progress ticker reusable across any Dojo module.
 * Pass a registered `category` (built-in `waiting`, `loading`, `syncing`, `building`, or a custom
 * category pushed to `DOJO_STATUS_MESSAGES`) and optionally a determinate `progress` value (`0..100`).
 */
@Component({
  selector: 'app-status-ticker',
  imports: [HlmButtonImports, HlmProgressImports, HlmCode, HlmMuted],
  providers: [StatusTickerViewModel],
  templateUrl: './status-ticker.html',
  styleUrl: './status-ticker.css',
})
export class StatusTicker {
  readonly category = input<DojoMessageCategory>(DOJO_MESSAGE_CATEGORIES.waiting);
  readonly messages = input<readonly string[] | null>(null);
  readonly progress = input<number | null>(null);
  readonly showControls = input(true);
  readonly ariaLabel = input('Status progress');

  protected readonly vm = inject(StatusTickerViewModel);
}
