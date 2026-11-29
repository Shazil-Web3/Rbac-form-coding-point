// @ts-nocheck -- ported unchanged from Documents/project.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import CurriculumCombobox from '../lms/components/admin/CurriculumCombobox';

const OPTIONS = [
  { id: 'a', text: 'Alpha (One)' },
  { id: 'b', text: 'Beta (Two)' },
  { id: 'c', text: 'Gamma (One)' },
];

function setup(extra: Record<string, unknown> = {}) {
  const onPick = jest.fn();
  render(
    <CurriculumCombobox
      label="Curriculum"
      placeholder="Select curriculum... Type to search"
      valueText=""
      options={OPTIONS}
      onPick={onPick}
      ariaLabel="Curriculum picker"
      {...extra}
    />
  );
  return { onPick };
}

test('does not auto-open: list appears only after click', () => {
  setup();
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.click(screen.getByPlaceholderText(/Type to search/));
  expect(screen.getByRole('listbox')).toBeTruthy();
});

test('typing filters by name and specialty', () => {
  setup();
  const input = screen.getByPlaceholderText(/Type to search/) as HTMLInputElement;
  fireEvent.click(input);
  fireEvent.change(input, { target: { value: 'gamma' } });
  expect(screen.getByText('Gamma (One)')).toBeTruthy();
  expect(screen.queryByText('Alpha (One)')).toBeNull();
  fireEvent.change(input, { target: { value: '(two)' } });
  expect(screen.getByText('Beta (Two)')).toBeTruthy();
  expect(screen.queryByText('Gamma (One)')).toBeNull();
});

test('Enter picks highlighted option, Escape only closes the list', () => {
  const { onPick } = setup();
  const input = screen.getByPlaceholderText(/Type to search/);
  fireEvent.click(input);
  fireEvent.change(input, { target: { value: 'beta' } });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onPick).toHaveBeenCalledWith('b');
  expect(screen.queryByRole('listbox')).toBeNull();
});

test('Escape closes the list without picking', () => {
  const { onPick } = setup();
  const input = screen.getByPlaceholderText(/Type to search/);
  fireEvent.click(input);
  fireEvent.change(input, { target: { value: 'alpha' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(onPick).not.toHaveBeenCalled();
  expect(screen.queryByRole('listbox')).toBeNull();
});
