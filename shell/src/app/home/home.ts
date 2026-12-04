import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmH1, HlmLead } from '@spartan-ng/helm/typography';
import { ModuleIcon } from '../ui/module-icon/module-icon';
import { HomeViewModel } from './home.view-model';

/** The landing page of the console. It names no module itself; the tiles are whatever the deployment's list holds. */
@Component({
  selector: 'app-home',
  imports: [RouterLink, HlmButtonImports, HlmCardImports, HlmH1, HlmLead, ModuleIcon],
  providers: [HomeViewModel],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home {
  protected readonly vm = inject(HomeViewModel);
}
