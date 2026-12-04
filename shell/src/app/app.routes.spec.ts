import type { Route } from '@angular/router';
import { routes } from './app.routes';

function collectNonRedirectRoutes(entries: readonly Route[], prefix = ''): { path: string; route: Route }[] {
  const result: { path: string; route: Route }[] = [];
  for (const route of entries) {
    const fullPath = [prefix, route.path ?? ''].filter(Boolean).join('/') || '/';
    if (!route.redirectTo) {
      result.push({ path: fullPath, route });
    }
    if (route.children) {
      result.push(...collectNonRedirectRoutes(route.children, fullPath === '/' ? '' : fullPath));
    }
  }
  return result;
}

describe('app routes lazy loading', () => {
  it('lazy-loads every routed screen and module without eager component references', async () => {
    const activeRoutes = collectNonRedirectRoutes(routes);
    expect(activeRoutes.length).toBeGreaterThan(0);

    for (const { path, route } of activeRoutes) {
      expect(route.component, `Route "${path}" must use loadComponent or loadChildren, not eager component`).toBeUndefined();
      expect(
        typeof route.loadComponent === 'function' || typeof route.loadChildren === 'function',
        `Route "${path}" must declare loadComponent or loadChildren`,
      ).toBe(true);

      if (typeof route.loadComponent === 'function') {
        const loaded = await route.loadComponent();
        expect(loaded, `Route "${path}" loadComponent resolved to empty value`).toBeTruthy();
      }
    }
  });
});
