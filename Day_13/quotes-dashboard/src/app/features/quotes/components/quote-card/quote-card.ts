import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { LikeFeedback } from '../../state/quotes.store';

/**
 * One quote: text, author, like count and the like action.
 *
 * Presentational only: it shows what it is given and emits `toggleLike` / `viewDetails`.
 * It never calls the API; QuotesStore decides what happens.
 */
@Component({
  selector: 'app-quote-card',
  imports: [RouterLink],
  templateUrl: './quote-card.html',
  styleUrl: './quote-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuoteCard {
  readonly quote = input.required<QuoteResponse>();
  /** False for anonymous visitors: they get a "Log in to like" link and no button. */
  readonly canLike = input.required<boolean>();
  /** A like/unlike for this quote is running: the button is disabled. */
  readonly pending = input(false);
  readonly feedback = input<LikeFeedback | null>(null);
  /** This quote is the one open in the detail panel. */
  readonly selected = input(false);

  /** Emits the quote id when the user clicks Like/Unlike. */
  readonly toggleLike = output<number>();
  /** Emits the quote id when the user asks to see this quote in the detail panel. */
  readonly viewDetails = output<number>();

  protected readonly likeCountLabel = computed(() => {
    const count = this.quote().likeCount;
    return count === 1 ? '1 like' : `${count} likes`;
  });

  protected readonly buttonLabel = computed(() => {
    const liked = this.quote().isLikedByCurrentUser;
    if (this.pending()) {
      return liked ? 'Unliking…' : 'Liking…';
    }
    return liked ? 'Unlike' : 'Like';
  });

  /**
   * Every card has a "Like" button, so the accessible name also says which quote.
   * It starts with the visible text, so voice control ("click Like") still works.
   */
  protected readonly buttonAccessibleName = computed(() => `${this.buttonLabel()} quote by ${this.quote().author}`);
  protected readonly detailsLabel = computed(() => (this.selected() ? 'Showing details' : 'View details'));
  protected readonly detailsAccessibleName = computed(() => `${this.detailsLabel()} of the quote by ${this.quote().author}`);
  protected readonly loginAccessibleName = computed(() => `Log in to like the quote by ${this.quote().author}`);

  protected onToggle(): void {
    if (!this.pending()) {
      this.toggleLike.emit(this.quote().id);
    }
  }
}
