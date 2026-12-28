import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ExportState } from '../../state/collection-export.store';
import { ExportPanel } from './export-panel';

describe('ExportPanel', () => {
  let fixture: ComponentFixture<ExportPanel>;
  let el: HTMLElement;
  let events: string[];

  const button = (name: 'request' | 'check' | 'download') =>
    el.querySelector<HTMLButtonElement>(`.export__${name}`);
  const status = () => el.querySelector('[role="status"]')!.textContent!.trim();
  const alert = () => el.querySelector('[role="alert"]')!.textContent!.trim();
  async function render(inputs: Partial<Record<string, unknown>> & { state: ExportState }) {
    for (const [name, value] of Object.entries({ canExport: false, ...inputs })) {
      fixture.componentRef.setInput(name, value);
    }
    await fixture.whenStable();
  }

  beforeEach(() => {
    fixture = TestBed.createComponent(ExportPanel);
    el = fixture.nativeElement as HTMLElement;
    document.body.append(el);
    events = [];
    const { componentInstance } = fixture;
    componentInstance.requestExport.subscribe(() => events.push('request'));
    componentInstance.checkAgain.subscribe(() => events.push('check'));
    componentInstance.download.subscribe(() => events.push('download'));
  });

  afterEach(() => el.remove());

  it.each<[ExportState, string, string, string]>([
    [{ phase: 'idle' }, '', '', 'Export CSV'],
    [{ phase: 'requesting' }, 'Requesting', '', 'Export CSV'],
    [{ phase: 'pending' }, 'Pending', '', 'Export CSV'],
    [{ phase: 'processing' }, 'Processing', '', 'Export CSV'],
    [{ phase: 'completed' }, 'Completed', '', 'Export again'],
    [{ phase: 'failed', message: 'Broken.' }, '', 'Broken.', 'Try again'],
    [{ phase: 'interrupted', message: 'Unknown.' }, '', 'Unknown.', 'Export CSV'],
    [{ phase: 'expired', message: 'Gone.' }, '', 'Gone.', 'Export again'],
  ])('%j', async (state, statusText, alertText, label) => {
    await render({ state });
    expect(status()).toContain(statusText);
    if (!statusText) expect(status()).toBe('');
    expect(alert()).toBe(alertText);
    expect(button('request')?.textContent?.trim()).toBe(label);
    expect(button('download') !== null).toBe(state.phase === 'completed');
    expect(button('check') !== null).toBe(state.phase === 'interrupted');
  });

  it('exports only when it is possible', async () => {
    await render({ state: { phase: 'pending' } });
    expect(button('request')?.getAttribute('aria-disabled')).toBe('true');
    button('request')!.click();
    expect(events).toEqual([]);
    await render({ state: { phase: 'idle' }, canExport: true });
    button('request')!.click();
    expect(events).toEqual(['request']);
  });

  it('empty collection: says what to do, linked to the button', async () => {
    await render({ state: { phase: 'idle' }, empty: true });
    const hint = el.querySelector(`#${button('request')!.getAttribute('aria-describedby')}`);
    expect(hint?.textContent).toContain('Add at least one quote');
  });

  it('download: once at a time; its error is announced', async () => {
    await render({ state: { phase: 'completed' } });
    button('download')!.click();
    await render({ state: { phase: 'completed' }, downloading: true });
    button('download')!.click();
    expect(events).toEqual(['download']);
    expect(button('download')?.textContent?.trim()).toBe('Downloading…');
    await render({ state: { phase: 'completed' }, downloading: false, downloadError: 'No file.' });
    expect(alert()).toBe('No file.');
  });

  it('says when the file is out of date', async () => {
    await render({ state: { phase: 'completed' }, outOfDate: true });
    expect(el.querySelector('.export__outdated')?.textContent).toContain('has changed');
  });

  it('"Check again" disappears after the click, so the focus moves to the heading', async () => {
    await render({ state: { phase: 'interrupted', message: 'Unknown.' } });
    button('check')!.click();
    expect(events).toEqual(['check']);
    expect(document.activeElement).toBe(el.querySelector('#export-heading'));
  });
});
