import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CreateCollectionForm } from './create-collection-form';

describe('CreateCollectionForm', () => {
  let fixture: ComponentFixture<CreateCollectionForm>;
  let el: HTMLElement;
  let submitted: string[];

  const input = () => el.querySelector<HTMLInputElement>('#collection-name')!;
  const error = () => el.querySelector('#collection-name-error')?.textContent ?? null;
  async function submit(name: string): Promise<void> {
    input().value = name;
    input().dispatchEvent(new Event('input'));
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
  }

  beforeEach(async () => {
    fixture = TestBed.createComponent(CreateCollectionForm);
    el = fixture.nativeElement as HTMLElement;
    document.body.append(el);
    submitted = [];
    fixture.componentInstance.submitted.subscribe((name) => submitted.push(name));
    await fixture.whenStable();
  });

  afterEach(() => el.remove());

  it('shows no error before the user has done anything', () => {
    expect(error()).toBeNull();
    expect(input().getAttribute('aria-invalid')).toBe('false');
  });

  it.each([
    ['', 'required'],
    ['   ', 'required'],
    ['ab', '3 to 80'],
    ['  ab  ', '3 to 80'],
    ['x'.repeat(81), '3 to 80'],
  ])('refuses %j, says why and focuses the field', async (name, text) => {
    await submit(name);
    expect(submitted).toEqual([]);
    expect(error()).toContain(text);
    expect(input().getAttribute('aria-describedby')).toContain('collection-name-error');
    expect(document.activeElement).toBe(input());
  });

  it.each([
    ['abc', 'abc'],
    ['  Stoic quotes ', 'Stoic quotes'],
    ['x'.repeat(80), 'x'.repeat(80)],
  ])('emits the trimmed name for %j', async (name, expected) => {
    await submit(name);
    expect(submitted).toEqual([expected]);
  });

  it('while busy: no second submit', async () => {
    fixture.componentRef.setInput('busy', true);
    await submit('Stoics');
    expect(submitted).toEqual([]);
    expect(el.querySelector('button')!.disabled).toBe(true);
  });

  it('a server error is announced and the typed name is kept', async () => {
    await submit('Stoics');
    fixture.componentRef.setInput('error', 'The server said no.');
    await fixture.whenStable();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('The server said no.');
    expect(input().value).toBe('Stoics');
  });
});
