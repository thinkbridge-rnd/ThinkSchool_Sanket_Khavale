import { SchemaPath, ValidationError, validate } from '@angular/forms/signals';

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
/** Frontend-only rule (the backend has no such minimum): English letters A-Z / a-z needed in each field. */
export const MIN_ENGLISH_LETTERS = 3;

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

/** A failed rule. `kind` is the key createQuoteErrorMessage looks up. */
export interface CreateQuoteRuleError extends ValidationError {
  readonly requiredLength?: number;
  readonly actualLength?: number;
}

/** One rule: checks the raw value, returns its error or null. */
export type CreateQuoteRule = (raw: string) => CreateQuoteRuleError | null;

/*
 * `required` and `maxLength` are written here instead of using the built-in
 * Signal Forms rules: those also set the native `required` / `maxlength`
 * attributes, and `maxlength` would stop the user typing past the limit, so the
 * "currently 201" message and the over-limit counter could never appear.
 */
const required: CreateQuoteRule = (raw) => (raw.length === 0 ? { kind: 'required' } : null);

function maxLength(requiredLength: number): CreateQuoteRule {
  return (raw) =>
    raw.length > requiredLength ? { kind: 'maxlength', requiredLength, actualLength: raw.length } : null;
}

/**
 * Runs the domain checks on the value the backend will validate.
 * Empty input is left to `required`, so only one message shows.
 */
function domainRules(normalize: (value: string) => string, isForbiddenControl: RegExp): CreateQuoteRule {
  return (raw) => {
    if (raw.length === 0) {
      return null;
    }
    const value = normalize(raw);
    if (value.length === 0) {
      return { kind: 'blank' };
    }
    if (!LETTER_OR_DIGIT.test(value)) {
      return { kind: 'letterOrDigit' };
    }
    if (isForbiddenControl.test(value)) {
      return { kind: 'controlChars' };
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
export function englishAuthorName(raw: string): CreateQuoteRuleError | null {
  if (raw.length === 0) {
    return null;
  }
  const value = normalizeAuthor(raw);
  if (value.length === 0 || !LETTER_OR_DIGIT.test(value) || CONTROL_CHAR.test(value)) {
    return null;
  }
  return ENGLISH_NAME.test(value) ? null : { kind: 'englishName' };
}

/**
 * At least MIN_ENGLISH_LETTERS English letters. Digits, spaces, special
 * characters and non-English letters are allowed here but do not count.
 * Stays silent when one of `earlierRules` already reports the value, so those
 * keep their own message.
 */
function minEnglishLetters(...earlierRules: readonly CreateQuoteRule[]): CreateQuoteRule {
  return (raw) => {
    if (earlierRules.some((rule) => rule(raw) !== null)) {
      return null;
    }
    const letterCount = raw.match(/[A-Za-z]/g)?.length ?? 0;
    return letterCount < MIN_ENGLISH_LETTERS ? { kind: 'minLetters' } : null;
  };
}

const authorDomainRules = domainRules(normalizeAuthor, CONTROL_CHAR);
const textDomainRules = domainRules(trimText, CONTROL_CHAR_EXCEPT_LINE_BREAKS);

/**
 * Author. Tabs and line breaks are accepted, because the backend turns them
 * into a single space before its control-character check (verified in
 * Quote.NormalizeAuthor / Quote.Validate). Other control characters are rejected.
 */
export const authorValidators: readonly CreateQuoteRule[] = [
  required,
  maxLength(AUTHOR_MAX_LENGTH),
  authorDomainRules,
  englishAuthorName,
  minEnglishLetters(required, authorDomainRules, englishAuthorName),
];

/** Text. Line breaks and tabs are allowed; any other control character is rejected. */
export const textValidators: readonly CreateQuoteRule[] = [
  required,
  maxLength(TEXT_MAX_LENGTH),
  textDomainRules,
  minEnglishLetters(required, textDomainRules),
];

/** Registers rules on a Signal Forms field. Every rule runs, so a value can have several errors. */
export function applyRules(path: SchemaPath<string>, rules: readonly CreateQuoteRule[]): void {
  for (const rule of rules) {
    validate(path, ({ value }) => rule(value()));
  }
}

/** Errors by key, the shape createQuoteErrorMessage reads. */
export type CreateQuoteErrorMap = Record<string, unknown>;

/** Turns a Signal Forms error list into errors by key, or null when there are none. */
export function toErrorMap(errors: readonly ValidationError[]): CreateQuoteErrorMap | null {
  if (errors.length === 0) {
    return null;
  }
  const map: CreateQuoteErrorMap = {};
  for (const error of errors) {
    const { requiredLength, actualLength } = error as CreateQuoteRuleError;
    map[error.kind] = requiredLength === undefined ? (error.message ?? true) : { requiredLength, actualLength };
  }
  return map;
}

/**
 * One message per field, in a fixed order. `server` is the backend's own
 * message, set on the field after a 400 and cleared by the next edit.
 */
export type CreateQuoteFieldLabel = 'Author' | 'Quote text';

export function createQuoteErrorMessage(
  label: CreateQuoteFieldLabel,
  errors: CreateQuoteErrorMap | null,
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
  if (errors['minLetters']) {
    return `${label} must contain at least ${MIN_ENGLISH_LETTERS} English letters (A–Z).`;
  }
  if (typeof errors['server'] === 'string') {
    return errors['server'];
  }
  return `${label} is not valid.`;
}
