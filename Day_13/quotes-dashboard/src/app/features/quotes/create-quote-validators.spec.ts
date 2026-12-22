/**
 * Create-quote validators against the backend rules in Day_3/QuotesApi
 * (CreateQuoteRequest [StringLength] on the raw value, then Quote.Create).
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';

import {
  AUTHOR_MAX_LENGTH,
  CreateQuoteRule,
  TEXT_MAX_LENGTH,
  applyRules,
  authorValidators,
  createQuoteErrorMessage,
  englishAuthorName,
  normalizeAuthor,
  textValidators,
  toErrorMap,
  trimText,
} from './create-quote-validators';

/** Errors of a real Signal Forms field that has these rules. */
const errorsOf = (value: string, rules: readonly CreateQuoteRule[]) =>
  TestBed.runInInjectionContext(() => toErrorMap(form(signal(value), (path) => applyRules(path, rules))().errors()));
const authorErrors = (value: string) => errorsOf(value, authorValidators);
const textErrors = (value: string) => errorsOf(value, textValidators);

describe('create-quote validators', () => {
  it('normalises like the backend: Author collapses whitespace, Text is trimmed', () => {
    expect(normalizeAuthor('  Robert \t\n  Frost  ')).toBe('Robert Frost');
    expect(normalizeAuthor('\u00A0Robert\u2003Frost\u0085')).toBe('Robert Frost');
    expect(trimText('\n  Two roads\n diverged \t')).toBe('Two roads\n diverged');
  });

  it('accepts ordinary values; Text accepts any Unicode letters and digits next to 3 English letters', () => {
    expect(authorErrors('Robert Frost')).toBeNull();
    // Author is now English-only (see the englishAuthorName tests below), so
    // 'Rūmī' and '2Pac' moved to the invalid Author examples there.
    expect(textErrors('Two roads diverged in a yellow wood.')).toBeNull();
    expect(textErrors('火 means fire, 2 of 5')).toBeNull();
  });

  it('required: an empty value', () => {
    expect(authorErrors('')).toEqual({ required: true });
    expect(textErrors('')).toEqual({ required: true });
  });

  it('blank: whitespace-only values, using the .NET whitespace set', () => {
    expect(authorErrors('   ')).toEqual({ blank: true });
    expect(authorErrors('\t\n')).toEqual({ blank: true });
    expect(textErrors(' \u00A0\u3000 ')).toEqual({ blank: true });
    // U+FEFF is not whitespace in .NET; the backend rejects it for having no letter or digit.
    expect(authorErrors('\uFEFF')).toEqual({ letterOrDigit: true });
  });

  it('maxlength: counts the RAW value, so padding cannot hide an oversized value', () => {
    expect(authorErrors('a'.repeat(AUTHOR_MAX_LENGTH))).toBeNull();
    expect(authorErrors('a'.repeat(AUTHOR_MAX_LENGTH + 1))?.['maxlength']).toBeTruthy();
    // 199 letters + 2 spaces = 201 raw characters: the backend's [StringLength] rejects it.
    expect(authorErrors(` ${'a'.repeat(AUTHOR_MAX_LENGTH - 1)} `)?.['maxlength']).toBeTruthy();

    expect(textErrors('a'.repeat(TEXT_MAX_LENGTH))).toBeNull();
    expect(textErrors('a'.repeat(TEXT_MAX_LENGTH + 1))?.['maxlength']).toBeTruthy();
    expect(textErrors(`${'a'.repeat(TEXT_MAX_LENGTH)}\n`)?.['maxlength']).toBeTruthy();
  });

  it('letterOrDigit: punctuation-only, symbols, and non-decimal numbers are rejected', () => {
    expect(authorErrors('...')).toEqual({ letterOrDigit: true });
    expect(textErrors('— ! ?')).toEqual({ letterOrDigit: true });
    expect(authorErrors('\u200B')).toEqual({ letterOrDigit: true }); // zero-width space
    expect(authorErrors('½')).toEqual({ letterOrDigit: true }); // Rune.IsLetterOrDigit: false
    expect(textErrors('²')).toEqual({ letterOrDigit: true });
  });

  it('Author: tabs and line breaks are accepted (the backend collapses them), other control chars are not', () => {
    expect(authorErrors('Robert\tFrost')).toBeNull();
    expect(authorErrors('Robert\r\nFrost')).toBeNull();
    expect(authorErrors('Robert\u0007Frost')).toEqual({ controlChars: true });
    expect(authorErrors('Robert\u0000')).toEqual({ controlChars: true });
    expect(authorErrors('Robert\u009F')).toEqual({ controlChars: true });
  });

  it('Text: line breaks and tabs are accepted, other control chars are not (after trimming)', () => {
    expect(textErrors('Line one\nLine two\r\n\tindented')).toBeNull();
    expect(textErrors('Bell\u0007')).toEqual({ controlChars: true });
    expect(textErrors('Vertical\vtab')).toEqual({ controlChars: true });
    // \v and \f at the ends are whitespace: the backend trims them away first.
    expect(textErrors('\vEdges\f')).toBeNull();
  });

  describe('Author: English-only name characters (englishAuthorName)', () => {
    it('accepts English names with spaces, hyphens, apostrophes and periods', () => {
      for (const name of ['Ganesh', 'Ganesh Patil', 'G. Patil', "O'Brien", 'Ganesh-Patil', 'John A. Smith']) {
        expect(authorErrors(name), name).toBeNull();
      }
    });

    it('rejects digits, symbols, underscores and non-English letters', () => {
      for (const name of [
        'Ganesh123',
        '12345',
        '@Ganesh',
        'Ganesh#Patil',
        'Ganesh@Patil',
        'गणेश',
        'Rahul_123',
        'Rūmī',
        '2Pac',
      ]) {
        expect(authorErrors(name), name).toEqual({ englishName: true });
      }
    });

    it('spaces-only, punctuation-only and spaces-with-punctuation stay invalid under the existing rules', () => {
      expect(authorErrors('    ')).toEqual({ blank: true });
      expect(authorErrors('.')).toEqual({ letterOrDigit: true });
      expect(authorErrors("-'.")).toEqual({ letterOrDigit: true });
      expect(authorErrors(" . - ' ")).toEqual({ letterOrDigit: true });
    });

    it('works on the normalised value: whitespace runs, tabs and line breaks still pass', () => {
      expect(authorErrors('  Ganesh \t\n Patil  ')).toBeNull();
      expect(englishAuthorName('Ganesh\r\nPatil')).toBeNull();
    });

    it('leaves existing errors to their own rules (one message each)', () => {
      expect(authorErrors('')).toEqual({ required: true });
      expect(authorErrors('Bad\u0007Name')).toEqual({ controlChars: true });
      // Over 200 characters is still reported by maxlength, also for non-English input.
      expect(authorErrors('a'.repeat(AUTHOR_MAX_LENGTH + 1))).toEqual({
        maxlength: { requiredLength: AUTHOR_MAX_LENGTH, actualLength: AUTHOR_MAX_LENGTH + 1 },
      });
      expect(Object.keys(authorErrors('1'.repeat(AUTHOR_MAX_LENGTH + 1)) ?? {}).sort()).toEqual([
        'englishName',
        'maxlength',
      ]);
    });

    it('does not apply to Text', () => {
      expect(textErrors('Ganesh गणेश 123 @#_')).toBeNull();
    });

    it('has its own message', () => {
      expect(createQuoteErrorMessage('Author', { englishName: true })).toBe(
        'Author name can contain only English letters, spaces, hyphens, apostrophes, and periods.',
      );
      // maxlength comes first when both apply.
      expect(
        createQuoteErrorMessage('Author', {
          maxlength: { requiredLength: 200, actualLength: 201 },
          englishName: true,
        }),
      ).toBe('Author must be 200 characters or fewer (currently 201).');
    });
  });

  describe('at least 3 English letters (minLetters)', () => {
    it('Text: counts only A-Z / a-z', () => {
      for (const value of ['??2', '123456', 'AB', 'A1 B2 !', '火', 'गणेश', 'éàü']) {
        expect(textErrors(value), value).toEqual({ minLetters: true });
      }
      for (const value of ['ABC', 'abc', 'A1B2C', 'a b c', 'Life is beautiful']) {
        expect(textErrors(value), value).toBeNull();
      }
    });

    it('Author: counts letters, not spaces or punctuation', () => {
      for (const value of ['AB', 'A B', 'A. B.', "O'B"]) {
        expect(authorErrors(value), value).toEqual({ minLetters: true });
      }
      // Digits are already rejected by the English-name rule, which keeps its own message.
      expect(authorErrors('A12')).toEqual({ englishName: true });
      for (const value of ['Ram', 'Ganesh', 'Ganesh Lohakare', 'J. R. R.']) {
        expect(authorErrors(value), value).toBeNull();
      }
    });

    it('has its own message', () => {
      expect(createQuoteErrorMessage('Author', { minLetters: true })).toBe(
        'Author must contain at least 3 English letters (A–Z).',
      );
      expect(createQuoteErrorMessage('Quote text', { minLetters: true })).toBe(
        'Quote text must contain at least 3 English letters (A–Z).',
      );
    });
  });

  it('gives one clear message per error, in a fixed order', () => {
    expect(createQuoteErrorMessage('Author', { required: true })).toBe('Author is required.');
    expect(createQuoteErrorMessage('Quote text', { blank: true })).toBe('Quote text cannot contain only spaces.');
    expect(
      createQuoteErrorMessage('Author', { maxlength: { requiredLength: 200, actualLength: 215 } }),
    ).toBe('Author must be 200 characters or fewer (currently 215).');
    expect(createQuoteErrorMessage('Quote text', { letterOrDigit: true })).toBe(
      'Quote text must contain at least one letter or number.',
    );
    expect(createQuoteErrorMessage('Author', { controlChars: true })).toContain('control characters');
    expect(createQuoteErrorMessage('Quote text', { server: 'From the server.' })).toBe('From the server.');
    expect(createQuoteErrorMessage('Quote text', null)).toBeNull();
  });
});
