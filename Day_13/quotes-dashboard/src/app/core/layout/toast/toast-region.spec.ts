/**
 * ToastService and ToastRegion: the queue, its timers and what is rendered.
 * jsdom runs no CSS animations, so here a removed toast is gone at once; the
 * movement itself can only be seen in a real browser.
 */
import { TestBed } from '@angular/core/testing';

import { ToastRegion } from './toast-region';
import { MAX_TOASTS, TOAST_DURATION_MS, ToastService } from './toast.service';

describe('ToastRegion', () => {
  let service: ToastService;
  let el: HTMLElement;

  const region = () => el.querySelector('.toast-region')!;
  const toasts = () => Array.from(el.querySelectorAll('.toast'));
  const messages = () => toasts().map((t) => t.querySelector('.toast__message')?.textContent?.trim());
  const show = (...texts: string[]) => {
    texts.forEach((text) => service.showSuccess(text));
    TestBed.tick();
  };
  const wait = (ms: number) => {
    vi.advanceTimersByTime(ms);
    TestBed.tick();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    service = TestBed.inject(ToastService);
    const fixture = TestBed.createComponent(ToastRegion);
    el = fixture.nativeElement as HTMLElement;
    fixture.autoDetectChanges();
    TestBed.tick();
  });

  afterEach(() => vi.useRealTimers());

  it('starts as an empty polite live region that announces only what is added', () => {
    expect(region().getAttribute('role')).toBe('status');
    expect(region().getAttribute('aria-live')).toBe('polite');
    expect(region().getAttribute('aria-atomic')).toBe('false');
    expect(toasts()).toHaveLength(0);
  });

  it('shows the message with a decorative icon and removes it after TOAST_DURATION_MS', () => {
    show('Saved.');
    expect(messages()).toEqual(['Saved.']);
    expect(el.querySelector('.toast__icon')?.getAttribute('aria-hidden')).toBe('true');

    wait(TOAST_DURATION_MS - 100);
    expect(toasts()).toHaveLength(1);
    wait(100);
    expect(toasts()).toHaveLength(0);
  });

  it('stacks up to three, oldest first', () => {
    show('A', 'B', 'C');
    expect(MAX_TOASTS).toBe(3);
    expect(messages()).toEqual(['A', 'B', 'C']);
  });

  it('a fourth toast pushes out the oldest; the others keep their elements', () => {
    show('A', 'B', 'C');
    const [, b, c] = toasts();
    show('D');
    expect(messages()).toEqual(['B', 'C', 'D']);
    expect(toasts()[0]).toBe(b); // moved, not rendered again
    expect(toasts()[1]).toBe(c);
    // Only D waits for A to fade before it comes in.
    const waiting = Array.from(el.querySelectorAll('.toast-slot--replacing'));
    expect(waiting.map((slot) => slot.querySelector('.toast__message')?.textContent)).toEqual(['D']);
  });

  it('a burst never leaves more than three, nor a timer without a toast', () => {
    show('A', 'B', 'C', 'D', 'E', 'F', 'G');
    expect(messages()).toEqual(['E', 'F', 'G']);
    expect(vi.getTimerCount()).toBe(3);
    wait(TOAST_DURATION_MS);
    expect(toasts()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('each toast has its own time, also after another was pushed out', () => {
    show('A');
    wait(1000);
    show('B');
    wait(1000);
    show('C');
    wait(1000);
    show('D'); // A leaves early
    wait(TOAST_DURATION_MS - 2000);
    expect(messages()).toEqual(['C', 'D']);
    wait(1000);
    expect(messages()).toEqual(['D']);
    wait(1000);
    expect(messages()).toEqual([]);
  });

  it('the dismiss button removes only its own toast, and its timer', () => {
    show('A', 'B', 'C');
    const button = toasts()[1].querySelector<HTMLButtonElement>('.toast__dismiss')!;
    expect(button.getAttribute('aria-label')).toBe('Dismiss notification');
    button.click();
    TestBed.tick();
    expect(messages()).toEqual(['A', 'C']);
    expect(vi.getTimerCount()).toBe(2);
  });

  it.each([
    ['showSuccess', 'alert--success'],
    ['showInfo', 'alert--info'],
    ['showError', 'alert--error'],
  ] as const)('%s: coloured by the shared %s style, with its own icon', (method, style) => {
    service[method]('Message');
    TestBed.tick();
    const styles = Array.from(toasts()[0].classList).filter((name) => name.startsWith('alert--'));
    expect(styles).toEqual([style]);
    expect(messages()).toEqual(['Message']);
    expect(toasts()[0].querySelectorAll('.toast__icon')).toHaveLength(1);
  });

  it('each variant has a different icon, so colour is not the only difference', () => {
    service.showSuccess('A');
    service.showInfo('B');
    service.showError('C');
    TestBed.tick();
    const icons = toasts().map((t) => t.querySelector('.toast__icon path')?.getAttribute('d'));
    expect(new Set(icons).size).toBe(3);
  });

  it('all variants share one queue and one duration', () => {
    service.showSuccess('A');
    service.showInfo('B');
    service.showError('C');
    service.showInfo('D');
    TestBed.tick();
    expect(messages()).toEqual(['B', 'C', 'D']);
    expect(vi.getTimerCount()).toBe(3);
    wait(TOAST_DURATION_MS);
    expect(toasts()).toHaveLength(0);
  });

  it('the same text twice gives two toasts', () => {
    show('Saved.', 'Saved.');
    expect(messages()).toEqual(['Saved.', 'Saved.']);
  });

  it('clears its timers when the app is destroyed', () => {
    show('A', 'B');
    TestBed.resetTestingModule();
    expect(vi.getTimerCount()).toBe(0);
  });
});
