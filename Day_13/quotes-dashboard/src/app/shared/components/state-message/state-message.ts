import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * A full-width message for a list state: error, empty, or no search matches,
 * with an optional action button (Retry, Clear search...). Presentational only.
 * Errors use role="alert"; everything else role="status".
 */
@Component({
  selector: 'app-state-message',
  templateUrl: './state-message.html',
  styleUrl: './state-message.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StateMessage {
  readonly tone = input<'info' | 'error'>('info');
  readonly title = input.required<string>();
  readonly message = input<string | null>(null);
  /** Label of the action button; no button when null. */
  readonly actionLabel = input<string | null>(null);

  readonly action = output<void>();
}
