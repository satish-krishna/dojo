import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', loadComponent: () => import('./home/home').then((m) => m.Home) },
  { path: ':module', loadComponent: () => import('./module-page/module-page').then((m) => m.ModulePage) },
];
