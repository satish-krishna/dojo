import { InjectionToken } from '@angular/core';
import type {
  DojoAuthPort,
  DojoBrandPort,
  DojoEventBusPort,
  DojoGatedSavePort,
  DojoNavPort,
} from './ports.js';
import type { DojoStatusMessagesPort } from './status-messages.js';

/** The capabilities a Dojo module receives from the shell. */
export const DOJO_AUTH = new InjectionToken<DojoAuthPort>('DOJO_AUTH');
export const DOJO_NAV = new InjectionToken<DojoNavPort>('DOJO_NAV');
export const DOJO_BRAND = new InjectionToken<DojoBrandPort>('DOJO_BRAND');
export const DOJO_EVENT_BUS = new InjectionToken<DojoEventBusPort>('DOJO_EVENT_BUS');
export const DOJO_GATED_SAVE = new InjectionToken<DojoGatedSavePort>('DOJO_GATED_SAVE');
export const DOJO_STATUS_MESSAGES = new InjectionToken<DojoStatusMessagesPort>('DOJO_STATUS_MESSAGES');
