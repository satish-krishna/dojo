import { bootstrapApplication } from '@angular/platform-browser';
import * as z from 'zod/mini';
import { appConfig } from './app/app.config';
import { App } from './app/app';

z.config({ jitless: true });

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
