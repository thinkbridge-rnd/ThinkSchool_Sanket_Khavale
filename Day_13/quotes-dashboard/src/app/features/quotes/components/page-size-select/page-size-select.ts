import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

/** Page sizes offered to the user (the backend accepts 1..100). */
export const PAGE_SIZES = [10, 20, 50, 100] as const;

/**
 * "Quotes per page": a drop-down list, used instead of a native <select> because
 * browsers do not let a page style the opened list of a native one.
 *
 * It follows the WAI-ARIA "select-only combobox" pattern: focus stays on the
 * combobox and aria-activedescendant names the highlighted option. Moving the
 * highlight changes nothing until the user chooses (Enter, Space or a click).
 */
@Component({
  selector: 'app-page-size-select',
  templateUrl: './page-size-select.html',
  styleUrl: './page-size-select.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageSizeSelect {
  readonly pageSize = input.required<number>();
  /** Emits only when a different size is chosen. */
  readonly pageSizeChange = output<number>();

  protected readonly sizes = PAGE_SIZES;
  protected readonly isOpen = signal(false);
  /** Index of the highlighted option while the list is open. */
  protected readonly activeIndex = signal(0);

  private readonly trigger = viewChild.required<ElementRef<HTMLElement>>('trigger');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');

  /** The list opens above the combobox; scroll if that is outside the window. */
  private readonly revealListEffect = afterRenderEffect(() => {
    this.list()?.nativeElement.scrollIntoView?.({ block: 'nearest' });
  });

  protected toggle(): void {
    if (this.isOpen()) {
      this.close();
    } else {
      this.open();
    }
  }

  protected close(): void {
    this.isOpen.set(false);
  }

  protected choose(size: number): void {
    this.close();
    if (size !== this.pageSize()) {
      this.pageSizeChange.emit(size);
    }
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || !this.handleKey(event.key)) {
      return; // not ours: Tab, for example, moves on (and losing focus closes the list)
    }
    event.preventDefault();
  }

  /** Returns true when the key was used. */
  private handleKey(key: string): boolean {
    const wasOpen = this.isOpen();
    const last = this.sizes.length - 1;

    switch (key) {
      case 'Enter':
      case ' ':
        if (wasOpen) {
          this.choose(this.sizes[this.activeIndex()]);
        } else {
          this.open();
        }
        return true;
      case 'Escape':
        this.close();
        return wasOpen;
      case 'ArrowDown':
      case 'ArrowUp':
        // The first press only opens the list, on the current size.
        if (wasOpen) {
          const step = key === 'ArrowDown' ? 1 : -1;
          this.activeIndex.update((index) => Math.min(last, Math.max(0, index + step)));
        } else {
          this.open();
        }
        return true;
      case 'Home':
      case 'End':
        this.open();
        this.activeIndex.set(key === 'Home' ? 0 : last);
        return true;
      default:
        return this.highlightByDigit(key);
    }
  }

  /** Typing a digit highlights the next size that starts with it: 1 -> 10, 1 again -> 100. */
  private highlightByDigit(key: string): boolean {
    if (!/^\d$/.test(key)) {
      return false;
    }
    if (!this.isOpen()) {
      this.open();
    }
    const count = this.sizes.length;
    for (let step = 1; step <= count; step++) {
      const index = (this.activeIndex() + step) % count;
      if (String(this.sizes[index]).startsWith(key)) {
        this.activeIndex.set(index);
        break;
      }
    }
    return true;
  }

  private open(): void {
    this.activeIndex.set(Math.max(0, this.sizes.findIndex((size) => size === this.pageSize())));
    this.isOpen.set(true);
    // Already focused, unless assistive technology or a script did the click. Losing focus closes the list.
    this.trigger().nativeElement.focus();
  }
}
