import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BrnAvatar } from '@spartan-ng/brain/avatar';
import { classes } from '@spartan-ng/helm/utils';

const avatarBase =
  'size-8 data-[size=lg]:size-10 data-[size=sm]:size-6 data-[size=xs]:size-5 group/avatar after:border-border relative flex shrink-0 select-none after:absolute after:inset-0 after:border after:mix-blend-darken dark:after:mix-blend-lighten';

const avatarVariants = {
  default: 'rounded-full after:rounded-full',
  'filled-square': 'rounded-lg bg-primary after:hidden',
  // A seal: one character on the brand's primary color, in a rounded square. Put the character straight in the content.
  seal: 'rounded-md bg-primary text-primary-foreground after:hidden items-center justify-center text-sm font-semibold leading-none group-data-[size=sm]/avatar:text-xs group-data-[size=xs]/avatar:text-xs',
} as const;

@Component({
  selector: 'hlm-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'data-slot': 'avatar',
    '[attr.data-size]': 'size()',
  },
  template: `
    @if (_image()?.canShow()) {
      <ng-content select="[hlmAvatarImage],[brnAvatarImage]" />
    } @else {
      <ng-content select="[hlmAvatarFallback],[brnAvatarFallback]" />
    }
    <ng-content />
  `,
})
export class HlmAvatar extends BrnAvatar {
  public readonly size = input<'default' | 'sm' | 'xs' | 'lg'>('default');

  /** 'seal' draws a module seal. 'filled-square' is the whole look: a rounded square filled with the primary color, with the border overlay hidden. 'default' is the round avatar with a border. */
  public readonly variant = input<'default' | 'filled-square' | 'seal'>('default');

  constructor() {
    super();
    classes(() => [avatarBase, avatarVariants[this.variant()]]);
  }
}
