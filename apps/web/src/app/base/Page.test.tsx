import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from './Page';
import { pageWidthAtom } from './pageWidth';

afterEach(cleanup);

function renderPage(ui: React.ReactElement) {
  const store = createStore();
  render(<Provider store={store}>{ui}</Provider>);
  return store;
}

describe('Page', () => {
  it('renders the title as the page heading, with its eyebrow', () => {
    renderPage(
      <Page eyebrow="Your training" title="Stats">
        body
      </Page>
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Stats' })).toBeTruthy();
    expect(screen.getByText('Your training')).toBeTruthy();
  });

  it('keeps the heading role when the title is a component', () => {
    renderPage(<Page title={<button type="button">Rename me</button>}>body</Page>);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Rename me');
  });

  it('shows a back link only when asked to', () => {
    renderPage(
      <Page title="Run" back="/runs" backLabel="Back to history">
        body
      </Page>
    );
    expect(screen.getByRole('link', { name: 'Back to history' }).getAttribute('href')).toBe(
      '/runs'
    );
    cleanup();
    renderPage(<Page title="Stats">body</Page>);
    expect(screen.queryByRole('link', { name: /back/i })).toBeNull();
  });

  it('runs a back callback', () => {
    const onBack = vi.fn();
    renderPage(
      <Page title="Edit block" back={onBack}>
        body
      </Page>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('publishes its width so the top bar can follow it', () => {
    const store = createStore();
    const { rerender } = render(
      <Provider store={store}>
        <Page title="Run" width="wide">
          body
        </Page>
      </Provider>
    );
    expect(store.get(pageWidthAtom)).toBe('wide');
    rerender(
      <Provider store={store}>
        <Page title="History">body</Page>
      </Provider>
    );
    expect(store.get(pageWidthAtom)).toBe('narrow');
  });
});
