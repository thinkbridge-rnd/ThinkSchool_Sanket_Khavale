import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';

import { AuthService } from '../../../../core/auth/auth.service';
import { StateMessage } from '../../../../shared/components/state-message/state-message';
import { CollectionQuotePicker } from '../../components/collection-quote-picker/collection-quote-picker';
import { CreateCollectionForm } from '../../components/create-collection-form/create-collection-form';
import { ExportPanel } from '../../components/export-panel/export-panel';
import { CollectionExportStore } from '../../state/collection-export.store';
import { CollectionStore, MAX_COLLECTION_QUOTES } from '../../state/collection.store';

/**
 * `/collections`: create a collection, add and remove quotes, export it as CSV.
 *
 * CollectionStore and CollectionExportStore hold the state, so it survives leaving the
 * page. This page wires them to the components, tells the export store when it is open
 * (polling runs only then), and moves the focus when the focused element disappears.
 */
@Component({
  selector: 'app-collections-page',
  imports: [RouterLink, StateMessage, CreateCollectionForm, CollectionQuotePicker, ExportPanel],
  templateUrl: './collections-page.html',
  styleUrl: './collections-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CollectionsPage {
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);
  protected readonly store = inject(CollectionStore);
  protected readonly exports = inject(CollectionExportStore);

  protected readonly maxQuotes = MAX_COLLECTION_QUOTES;

  /** 'signed-out': the session ended while the page was open (the guard checks only on entry). */
  protected readonly view = computed(() => {
    if (!this.auth.isAuthenticated()) return 'signed-out';
    if (this.auth.userId() === null) return 'unsupported';
    return this.store.collection() ? 'collection' : 'create';
  });

  /** Why quotes cannot be added or removed at the moment. */
  protected readonly lockReason = computed(() =>
    this.store.operation() === 'export'
      ? 'You can add or remove quotes when the export has finished.'
      : null,
  );

  /** "Start a new collection" was clicked. Closed again when the collection changes. */
  protected readonly confirmingNew = linkedSignal({
    source: () => this.store.collection()?.id,
    computation: () => false,
  });

  private readonly pageHeading = viewChild.required<ElementRef<HTMLElement>>('pageHeading');
  private readonly collectionHeading = viewChild<ElementRef<HTMLElement>>('collectionHeading');
  private readonly newCollectionHeading =
    viewChild<ElementRef<HTMLElement>>('newCollectionHeading');
  private readonly removeButtons = viewChildren<ElementRef<HTMLButtonElement>>('removeButton');

  /** Position of the quote being removed, to choose where the focus goes afterwards. */
  private removing: { quoteId: number; index: number } | null = null;

  private readonly focusAfterRemoveEffect = effect(() => {
    const quoteIds = this.store.quoteIds();
    const finished = this.store.operation() !== 'remove';
    const removing = this.removing;
    if (!removing || !finished) return;
    this.removing = null;
    if (quoteIds.has(removing.quoteId)) return; // it failed: the focus is still on the button
    this.focusAfterRender(() => {
      const buttons = this.removeButtons();
      return buttons[Math.min(removing.index, buttons.length - 1)] ?? this.collectionHeading();
    });
  });

  /** The form is replaced by the new collection, and the other way round. */
  private lastView = this.view();
  private readonly focusAfterViewChangeEffect = effect(() => {
    const view = this.view();
    if (view === this.lastView) return;
    this.lastView = view;
    this.focusAfterRender(() => this.collectionHeading() ?? this.pageHeading());
  });

  constructor() {
    this.exports.attach();
    inject(DestroyRef).onDestroy(() => this.exports.detach());
    // Land on the heading, so screen readers announce the new page.
    afterNextRender(() => this.pageHeading().nativeElement.focus());
  }

  protected failureFor(operation: 'create' | 'add' | 'remove', quoteId: number | null = null) {
    const failure = this.store.failure();
    return failure?.operation === operation && failure.quoteId === quoteId ? failure.message : null;
  }

  protected remove(quoteId: number, index: number): void {
    if (this.store.operation() !== null) return;
    this.removing = { quoteId, index };
    this.store.removeQuote(quoteId);
  }

  /** Opens or closes the confirmation. The clicked button is replaced, so the focus moves. */
  protected confirmNew(confirming: boolean): void {
    this.confirmingNew.set(confirming);
    this.focusAfterRender(() => this.newCollectionHeading());
  }

  protected startNew(): void {
    this.exports.startNewCollection();
  }

  private focusAfterRender(target: () => ElementRef<HTMLElement> | undefined): void {
    afterNextRender(() => target()?.nativeElement.focus(), { injector: this.injector });
  }
}
