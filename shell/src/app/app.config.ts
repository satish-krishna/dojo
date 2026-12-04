import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideSpartanHlm } from '@spartan-ng/helm/utils';
import { provideActivityLogging } from './activity';
import { routes } from './app.routes';
import { BrandService } from './brand/brand.service';
import { provideShellIcons } from './brand/shell-icons';
import { provideShellContract } from './shell-contract';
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
  ],
};
