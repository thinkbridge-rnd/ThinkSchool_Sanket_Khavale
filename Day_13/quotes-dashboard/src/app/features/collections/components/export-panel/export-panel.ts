import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  output,
  viewChild,
} from '@angular/core';

import { ExportState } from '../../state/collection-export.store';

const STATUS_TEXT: Readonly<Record<ExportState['phase'], string>> = {
  idle: '',
  requesting: 'Requesting the export…',
  pending: 'Pending: the export is waiting to start.',
  processing: 'Processing: the CSV file is being created.',
  completed: 'Completed: the CSV file is ready.',
  failed: '',
  interrupted: '',
  expired: '',
};

/** Export status and buttons. Presentational only: CollectionExportStore does the work. */
@Component({
  selector: 'app-export-panel',
  templateUrl: './export-panel.html',
  styleUrl: './export-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExportPanel {
  readonly state = input.required<ExportState>();
  readonly canExport = input.required<boolean>();
  readonly empty = input(false);
  readonly outOfDate = input(false);
  readonly downloading = input(false);
  readonly downloadError = input<string | null>(null);

  readonly requestExport = output<void>();
  readonly checkAgain = output<void>();
  readonly download = output<void>();

  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  protected readonly statusText = computed(() => STATUS_TEXT[this.state().phase]);
  protected readonly running = computed(() =>
    ['requesting', 'pending', 'processing'].includes(this.state().phase),
  );
  protected readonly errorMessage = computed(() => {
    const state = this.state();
    return 'message' in state ? state.message : null;
  });
  protected readonly exportLabel = computed(() => {
    switch (this.state().phase) {
      case 'failed':
        return 'Try again';
      case 'completed':
      case 'expired':
        return 'Export again';
      default:
        return 'Export CSV';
    }
  });

  protected onExport(): void {
    if (this.canExport()) this.requestExport.emit();
  }

  protected onCheckAgain(): void {
    // The button disappears; do not lose the keyboard position with it.
    this.heading().nativeElement.focus();
    this.checkAgain.emit();
  }

  protected onDownload(): void {
    if (!this.downloading()) this.download.emit();
  }
}
