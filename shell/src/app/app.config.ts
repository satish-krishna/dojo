import { ApplicationConfig, DestroyRef, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideSpartanHlm } from '@spartan-ng/helm/utils';
import { provideActivityLogging } from './activity';
import { routes } from './app.routes';
import { BrandService } from './brand/brand.service';
import { provideShellIcons } from './brand/shell-icons';
import { DesktopSettingsOperations } from './operations/desktop-settings.operations';
import { provideShellContract, ShellAuthService, ShellEventRelayService } from './shell-contract';
import { dojoHttpLoggingInterceptor, provideTransport } from './transport';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideSpartanHlm(),
    provideShellIcons(),
    provideHttpClient(withFetch(), withInterceptors([dojoHttpLoggingInterceptor])),
    // jig's contract layer: IPC under a Tauri wrapper, HTTP in the browser, chosen once here. HTTP paths are relative
    // to the base href, so the base URL is empty.
    provideTransport(''),
    provideShellContract(),
    provideActivityLogging(),
    // The brand is applied before the first render, so no screen ever shows the unbranded fallback for long.
    provideAppInitializer(() => inject(BrandService).load()),
    // Hydrate the signed-in person from the host BFF (/api/auth/me) and bridge host SSE events (/api/events) when
    // running behind a live Dojo.Host; degrades quietly in host-offline previews.
    provideAppInitializer(async () => {
      const auth = inject(ShellAuthService);
      const relay = inject(ShellEventRelayService);
      const settings = inject(DesktopSettingsOperations);
      const destroyRef = inject(DestroyRef);
      const hostLive = await auth.hydrate();
      if (!hostLive || typeof EventSource === 'undefined') {
        return;
      }
      let apiOrigin = '';
      try {
        const snap = await settings.load();
        apiOrigin = (snap.isDesktop ? snap.activeSidecarUrl : snap.settings.sidecarUrl).trim().replace(/\/+$/, '');
      } catch {
        apiOrigin = '';
      }
      relay.connect(`${apiOrigin}/api/events`, destroyRef);
    }),
  ],
};
