import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';

/**
 * Client-side copy of the POST /api/quotes rules (backend: Day_3/QuotesApi, not modified).
 *
 * The backend checks a value twice:
 *  1. `[Required, StringLength(max, MinimumLength = 1)]` on the RAW request value.
 *  2. `Quote.Create`: Author is normalised (every run of whitespace becomes one
 *     space, ends trimmed), Text is trimmed; then the normalised value must be
 *     non-blank, contain a letter or digit, and contain no control characters
 *     (Text may keep `\n`, `\r`, `\t`).
 *
 * So the length check here uses the raw value (never trimmed or normalised), and
 * the other checks use the value the backend will validate. The form always
 * sends the raw value; nothing is normalised on the way out.
 */
export const AUTHOR_MAX_LENGTH = 200;
export const TEXT_MAX_LENGTH = 1000;

/**
 * .NET `char.IsWhiteSpace`: Unicode Zs/Zl/Zp plus U+0009-U+000D and U+0085.
 * Not JS `\s`, which also matches U+FEFF and misses U+0085.
 */
const NET_WHITESPACE = '\\p{Zs}\\p{Zl}\\p{Zp}\\t\\n\\v\\f\\r\\u0085';
const WHITESPACE_RUN = new RegExp(`[${NET_WHITESPACE}]+`, 'gu');
const EDGE_WHITESPACE = new RegExp(`^[${NET_WHITESPACE}]+|[${NET_WHITESPACE}]+$`, 'gu');

/** .NET `Rune.IsLetterOrDigit`: any letter, or a DECIMAL digit (not ½ or ²). */
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;
/** .NET `char.IsControl` is Unicode Cc. */
const CONTROL_CHAR = /\p{Cc}/u;
/** Text keeps line breaks and tabs: Cc other than \n, \r, \t. */
const CONTROL_CHAR_EXCEPT_LINE_BREAKS = /(?![\n\r\t])\p{Cc}/u;

/** Backend `NormalizeAuthor`: split on whitespace, drop empties, join with one space. */
export function normalizeAuthor(value: string): string {
  return value.split(WHITESPACE_RUN).filter((part) => part.length > 0).join(' ');
}

/** Backend `string.Trim()` (same whitespace set as .NET). */
export function trimText(value: string): string {
  return value.replace(EDGE_WHITESPACE, '');
}

/**
 * Runs the domain checks on the value the backend will validate.
 * Empty input is left to Validators.required, so only one message shows.
 */
function domainRules(normalize: (value: string) => string, isForbiddenControl: RegExp): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null => {
    const raw = control.value ?? '';
    if (raw.length === 0) {
      return null;
    }
    const value = normalize(raw);
    if (value.length === 0) {
      return { blank: true };
    }
    if (!LETTER_OR_DIGIT.test(value)) {
      return { letterOrDigit: true };
    }
    if (isForbiddenControl.test(value)) {
      return { controlChars: true };
    }
    return null;
  };
}

/** English name characters: A-Z, a-z, space, hyphen, apostrophe, period. */
const ENGLISH_NAME = /^[A-Za-z .'-]+$/;

/**
 * Author only, added ON TOP of the backend-mirroring rules above: the name may
 * contain only English letters, spaces, hyphens, apostrophes and periods.
 *
 * It checks the normalised value (whitespace runs already turned into one
 * space), so tabs and line breaks still behave as before. It stays silent when
 * an existing rule already reports the value (blank, no letter or digit,
 * control characters), so those keep their own message. Because the value must
 * then contain a letter or digit and digits are not allowed here, a valid name
 * always contains at least one English letter.
 */
export function englishAuthorName(control: AbstractControl<string>): ValidationErrors | null {
  const raw = control.value ?? '';
  if (raw.length === 0) {
    return null;
  }
  const value = normalizeAuthor(raw);
  if (value.length === 0 || !LETTER_OR_DIGIT.test(value) || CONTROL_CHAR.test(value)) {
    return null;
  }
  return ENGLISH_NAME.test(value) ? null : { englishName: true };
}

/**
 * Author. Tabs and line breaks are accepted, because the backend turns them
 * into a single space before its control-character check (verified in
 * Quote.NormalizeAuthor / Quote.Validate). Other control characters are rejected.
 */
export const authorValidators: ValidatorFn[] = [
  Validators.required,
  Validators.maxLength(AUTHOR_MAX_LENGTH),
  domainRules(normalizeAuthor, CONTROL_CHAR),
  englishAuthorName,
];

/** Text. Line breaks and tabs are allowed; any other control character is rejected. */
export const textValidators: ValidatorFn[] = [
  Validators.required,
  Validators.maxLength(TEXT_MAX_LENGTH),
  domainRules(trimText, CONTROL_CHAR_EXCEPT_LINE_BREAKS),
];

/**
 * One message per field, in a fixed order. `server` is the backend's own
 * message, set on the control after a 400 and cleared by the next edit.
 */
export type CreateQuoteFieldLabel = 'Author' | 'Quote text';

export function createQuoteErrorMessage(
  label: CreateQuoteFieldLabel,
  errors: ValidationErrors | null,
): string | null {
  if (!errors) {
    return null;
  }
  if (errors['required']) {
    return `${label} is required.`;
  }
  if (errors['blank']) {
    return `${label} cannot contain only spaces.`;
  }
  if (errors['maxlength']) {
    const { requiredLength, actualLength } = errors['maxlength'] as { requiredLength: number; actualLength: number };
    return `${label} must be ${requiredLength} characters or fewer (currently ${actualLength}).`;
  }
  if (errors['letterOrDigit']) {
    return `${label} must contain at least one letter or number.`;
  }
  if (errors['controlChars']) {
    return label === 'Author'
      ? 'Author contains hidden control characters. Remove them and try again.'
      : 'Quote text contains hidden control characters. Only line breaks and tabs are allowed.';
  }
  if (errors['englishName']) {
    return 'Author name can contain only English letters, spaces, hyphens, apostrophes, and periods.';
  }
  if (typeof errors['server'] === 'string') {
    return errors['server'];
  }
  return `${label} is not valid.`;
}
