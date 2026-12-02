import { Component, computed, input } from '@angular/core';
import { NgIcon } from '@ng-icons/core';
import { HlmAvatarImports } from '@spartan-ng/helm/avatar';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { shellIconName } from '../../brand/shell-icons';

/**
 * Draws a module's icon as its brand names it: `seal:道` becomes a seal, `icon:house` a named icon from the shell's icon
 * set. The icon is decoration beside a visible label, so it is hidden from assistive technology.
 */
@Component({
  selector: 'app-module-icon',
  imports: [NgIcon, HlmAvatarImports, HlmIconImports],
  templateUrl: './module-icon.html',
  styleUrl: './module-icon.css',
  host: { 'aria-hidden': 'true' },
})
export class ModuleIcon {
  readonly icon = input.required<string>();
  readonly size = input<'xs' | 'default'>('xs');

  protected readonly seal = computed(() => (this.icon().startsWith('seal:') ? this.icon().slice('seal:'.length) : null));
  protected readonly iconName = computed(() => shellIconName(this.icon().slice('icon:'.length)));
}
