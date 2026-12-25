import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** One labelled number in the dashboard summary. Presentational only. */
@Component({
  selector: 'app-stat-card',
  imports: [DecimalPipe],
  templateUrl: './stat-card.html',
  styleUrl: './stat-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatCard {
  readonly label = input.required<string>();
  /** Null while the value is not known: a grey bar while loading, otherwise a dash. Never 0. */
  readonly value = input.required<number | null>();
  readonly loading = input(false);
  readonly hint = input<string | null>(null);
}
