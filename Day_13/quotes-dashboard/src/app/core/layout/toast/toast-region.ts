import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { ToastService } from './toast.service';

/**
 * The bottom-right stack of toasts, part of the app shell so it survives a page
 * change. The live region is always present, so each new toast is announced.
 *
 * ToastService decides which toasts exist. Entering, leaving and closing the gap are
 * CSS animations; Angular keeps a removed toast in the page until its leave animation ends.
 */
@Component({
  selector: 'app-toast-region',
  templateUrl: './toast-region.html',
  styleUrl: './toast-region.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToastRegion {
  protected readonly toast = inject(ToastService);
}
