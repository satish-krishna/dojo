import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', loadComponent: () => import('./home/home').then((m) => m.Home) },
  { path: 'activity', loadComponent: () => import('./activity/activity-page').then((m) => m.ActivityPage) },
  { path: 'settings', loadComponent: () => import('./settings/settings-page').then((m) => m.SettingsPage) },
  { path: ':module', loadComponent: () => import('./module-page/module-page').then((m) => m.ModulePage) },
  { path: ':module/:itemId', loadComponent: () => import('./module-page/module-page').then((m) => m.ModulePage) },
];
