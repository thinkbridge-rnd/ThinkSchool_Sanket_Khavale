import { ComponentFixture, TestBed } from '@angular/core/testing';

import { PageSizeSelect } from './page-size-select';

describe('PageSizeSelect', () => {
  let fixture: ComponentFixture<PageSizeSelect>;
  let el: HTMLElement;
  let emitted: number[];

  const combobox = () => el.querySelector<HTMLElement>('[role="combobox"]')!;
  const list = () => el.querySelector<HTMLElement>('[role="listbox"]');
  const options = () => Array.from(el.querySelectorAll<HTMLElement>('[role="option"]'));
  const labels = (items: HTMLElement[]) => items.map((item) => item.textContent?.trim());
  /** Text of the option that aria-activedescendant points to. */
  const active = () => {
    const id = combobox().getAttribute('aria-activedescendant');
    return id === null ? null : el.querySelector(`#${id}`)?.textContent?.trim();
  };

  /** Presses a key on the combobox; returns true when the component used it. */
  async function press(key: string, init: KeyboardEventInit = {}): Promise<boolean> {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
    combobox().dispatchEvent(event);
    await fixture.whenStable();
    return event.defaultPrevented;
  }

  beforeEach(async () => {
    fixture = TestBed.createComponent(PageSizeSelect);
    el = fixture.nativeElement as HTMLElement;
    emitted = [];
    fixture.componentInstance.pageSizeChange.subscribe((size) => emitted.push(size));
    fixture.componentRef.setInput('pageSize', 20);
    await fixture.whenStable();
  });

  it('closed: a focusable, labelled combobox showing the current size', () => {
    expect(combobox().textContent?.trim()).toBe('20');
    expect(combobox().tabIndex).toBe(0);
    expect(combobox().getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector(`#${combobox().getAttribute('aria-labelledby')}`)?.textContent).toBe('Quotes per page:');
    expect(list()).toBeNull();
  });

  it('click: opens 10, 20, 50 and 100 with the current size selected; a second click closes', async () => {
    combobox().click();
    await fixture.whenStable();
    expect(document.activeElement).toBe(combobox());
    expect(combobox().getAttribute('aria-expanded')).toBe('true');
    expect(combobox().getAttribute('aria-controls')).toBe(list()!.id);
    expect(labels(options())).toEqual(['10', '20', '50', '100']);
    expect(labels(options().filter((o) => o.getAttribute('aria-selected') === 'true'))).toEqual(['20']);
    expect(active()).toBe('20');

    combobox().click();
    await fixture.whenStable();
    expect(list()).toBeNull();
    expect(emitted).toEqual([]);
  });

  it('clicking an option emits it and closes; the current size emits nothing', async () => {
    combobox().click();
    await fixture.whenStable();
    options()[2].click();
    await fixture.whenStable();
    expect(emitted).toEqual([50]);
    expect(list()).toBeNull();

    combobox().click();
    await fixture.whenStable();
    options()[1].click(); // the input still says 20
    await fixture.whenStable();
    expect(emitted).toEqual([50]);
    expect(list()).toBeNull();
  });

  it.each(['Enter', ' ', 'ArrowDown', 'ArrowUp'])('key "%s" opens on the current size', async (key) => {
    expect(await press(key)).toBe(true);
    expect(active()).toBe('20');
    expect(emitted).toEqual([]);
  });

  it('arrows, Home and End move the highlight without choosing, and stop at the ends', async () => {
    await press('ArrowDown');
    await press('ArrowDown');
    expect(active()).toBe('50');
    await press('End');
    await press('ArrowDown');
    expect(active()).toBe('100');
    await press('Home');
    await press('ArrowUp');
    expect(active()).toBe('10');
    expect(el.querySelectorAll('.page-size__option--active')).toHaveLength(1);
    expect(emitted).toEqual([]);
  });

  it.each(['Enter', ' '])('key "%s" on the open list chooses the highlighted size', async (key) => {
    await press('End');
    await press(key);
    expect(emitted).toEqual([100]);
    expect(list()).toBeNull();
  });

  it('digits jump to matching sizes', async () => {
    await press('1');
    expect(active()).toBe('100');
    await press('1');
    expect(active()).toBe('10');
    await press('5');
    expect(active()).toBe('50');
  });

  it('Escape and losing focus close without choosing', async () => {
    await press('End');
    expect(await press('Escape')).toBe(true);
    expect(list()).toBeNull();
    expect(await press('Escape')).toBe(false); // nothing to close: left to the page

    await press('End');
    combobox().dispatchEvent(new FocusEvent('blur'));
    await fixture.whenStable();
    expect(list()).toBeNull();
    expect(emitted).toEqual([]);
  });

  it('leaves Tab and browser shortcuts alone', async () => {
    expect(await press('Tab')).toBe(false);
    expect(await press('1', { ctrlKey: true })).toBe(false);
    expect(list()).toBeNull();
  });

  it('hover highlights, and pressing the mouse on the list keeps focus on the combobox', async () => {
    await press('Enter');
    options()[3].dispatchEvent(new Event('pointerenter'));
    await fixture.whenStable();
    expect(active()).toBe('100');

    const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    options()[3].dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);
  });
});
