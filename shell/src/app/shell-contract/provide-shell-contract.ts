import { type EnvironmentProviders, makeEnvironmentProviders } from '@angular/core';
import {
  DOJO_AUTH,
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_GATED_SAVE,
  DOJO_NAV,
  DOJO_STATUS_MESSAGES,
} from '@satish-krishna/dojo-shell-contract';
import { ShellAuthService } from './shell-auth.service';
import { ShellBrandService } from './shell-brand.service';
import { ShellEventBusService } from './shell-event-bus.service';
import { ShellGatedSaveService } from './shell-gated-save.service';
import { ShellNavService } from './shell-nav.service';
import { ShellStatusMessagesService } from './shell-status-messages.service';

/** Registers the `@satish-krishna/dojo-shell-contract` tokens at application root so modules can inject them. */
export function provideShellContract(): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: DOJO_AUTH, useExisting: ShellAuthService },
    { provide: DOJO_NAV, useExisting: ShellNavService },
    { provide: DOJO_BRAND, useExisting: ShellBrandService },
    { provide: DOJO_EVENT_BUS, useExisting: ShellEventBusService },
    { provide: DOJO_GATED_SAVE, useExisting: ShellGatedSaveService },
    { provide: DOJO_STATUS_MESSAGES, useExisting: ShellStatusMessagesService },
  ]);
}
