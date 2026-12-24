import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { AppHeader } from './core/layout/app-header/app-header';
import { ToastRegion } from './core/layout/toast/toast-region';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AppHeader, ToastRegion],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {}
