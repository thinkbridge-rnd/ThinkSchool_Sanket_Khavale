import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { AppHeader } from './core/layout/app-header/app-header';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AppHeader],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {}
