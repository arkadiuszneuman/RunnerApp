import { ThemeProvider } from '@mui/material/styles';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { type MultiplyStage, Timespan } from '@runner/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import objectSupport from 'dayjs/plugin/objectSupport';
import { Provider, useAtomValue } from 'jotai';
import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it } from 'vitest';
import { programAtom, programInternalAtom } from '../atoms';
import theme from '../theme';
import EditStage from './EditStage';
import Program from './Program';
import { editingSectionAtom } from './atoms';

dayjs.extend(objectSupport);

/** As parseProgram (Import) and the watch scan produce them: blocks without an id. */
function importedProgram(): MultiplyStage[] {
  return [
    {
      times: 1,
      stages: [{ type: 'simple', speedType: 'bmp', bmp: 140, duration: Timespan.fromMinutes(10) }],
    },
    {
      times: 4,
      stages: [{ type: 'sprint', speedType: 'bmp', bmp: 175, duration: Timespan.fromMinutes(2) }],
    },
  ];
}

/** The /add-program page's switch between the block list and the block editor. */
function Builder() {
  const editing = useAtomValue(editingSectionAtom);
  return editing ? <EditStage /> : <Program />;
}

function renderBuilder() {
  const store = createStore();
  store.set(programInternalAtom, { stages: importedProgram(), cooldown: false });
  render(
    <Provider store={store}>
      <ThemeProvider theme={theme}>
        <LocalizationProvider dateAdapter={AdapterDayjs}>
          <Builder />
        </LocalizationProvider>
      </ThemeProvider>
    </Provider>
  );
  return store;
}

afterEach(cleanup);

// The first render pulls in MUI's date pickers cold: ~3 s alone, past the 5 s default once the
// whole suite runs in parallel (it timed out that way on main too).
describe('editing a program block', { timeout: 20_000 }, () => {
  it('updates a block without an id in place instead of adding a copy', () => {
    const store = renderBuilder();

    fireEvent.click(screen.getByText('Block 1'));
    expect(screen.getByText('Edit block')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('BPM'), { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));

    const program = store.get(programAtom);
    expect(program).toHaveLength(2);
    expect(program[0].stages[0]).toMatchObject({ speedType: 'bmp', bmp: 150 });
    expect(program[0].id).toBeDefined();
    expect(program[1].times).toBe(4);
  });

  it('deletes a block without an id', () => {
    const store = renderBuilder();

    fireEvent.click(screen.getByText('Block 2'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete block' }));

    const program = store.get(programAtom);
    expect(program).toHaveLength(1);
    expect(program[0].stages[0]).toMatchObject({ bmp: 140 });
  });

  it('adds a new block at the end', () => {
    const store = renderBuilder();
    act(() =>
      store.set(editingSectionAtom, {
        index: null,
        block: {
          times: 1,
          stages: [
            { type: 'simple', speedType: 'bmp', bmp: 142, duration: Timespan.fromMinutes(5) },
          ],
        },
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add to program' }));

    const program = store.get(programAtom);
    expect(program).toHaveLength(3);
    expect(program[2].stages[0]).toMatchObject({ bmp: 142 });
  });
});
