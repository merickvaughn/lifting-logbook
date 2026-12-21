import { render, screen } from '@testing-library/react';
import { IMPORT_LIST_LIMIT } from '@lifting-logbook/types/values';
import { CappedList } from './CappedList';

const items = (n: number) => Array.from({ length: n }, (_, i) => `Row ${i + 1}`);

function renderList(list: string[], total: number, kind: 'error' | 'skip' = 'error') {
  render(
    <CappedList
      items={list}
      total={total}
      kind={kind}
      listClassName="list"
      noteClassName="note"
      renderItem={(item) => <li key={item}>{item}</li>}
    />,
  );
}

describe('CappedList (#927)', () => {
  it('shows every item and no note when the total fits', () => {
    renderList(items(3), 3);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByText(/not shown/)).not.toBeInTheDocument();
  });

  it('counts the rows the server left out from the total', () => {
    renderList(items(IMPORT_LIST_LIMIT), IMPORT_LIST_LIMIT + 7);
    expect(screen.getAllByRole('listitem')).toHaveLength(IMPORT_LIST_LIMIT);
    expect(screen.getByText('…and 7 more error(s) not shown.')).toHaveClass('note');
  });

  it('cuts a longer list itself, so no caller can render past the limit', () => {
    renderList(items(IMPORT_LIST_LIMIT + 2), IMPORT_LIST_LIMIT + 2, 'skip');
    expect(screen.getAllByRole('listitem')).toHaveLength(IMPORT_LIST_LIMIT);
    expect(screen.getByRole('list')).toHaveClass('list');
    expect(screen.getByText('…and 2 more skipped row(s) not shown.')).toBeInTheDocument();
  });
});
