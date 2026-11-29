import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TitleRequiredModal from '../TitleRequiredModal';

const setup = (props = {}) => {
  const handlers = {
    onSave: jest.fn().mockResolvedValue(true),
    onLeaveWithoutSaving: jest.fn(),
    onStay: jest.fn()
  };
  render(<TitleRequiredModal open itemType="document" {...handlers} {...props} />);
  return handlers;
};

describe('title required popup', () => {
  test('asks for the title and refuses to save an empty one', async () => {
    const { onSave } = setup();
    expect(await screen.findByText(/write the document title first/i)).toBeTruthy();
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText(/is required/i)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  test('saves with the typed title (trimmed)', async () => {
    const { onSave } = setup();
    fireEvent.change(await screen.findByPlaceholderText('Document title'), { target: { value: '  My plan  ' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('My plan'));
  });

  test('"Leave without saving" only shows when the user is leaving', async () => {
    setup();
    await screen.findByText('Stay');
    expect(screen.queryByText('Leave without saving')).toBeNull();
  });

  test('when leaving: Leave without saving and Stay call their handlers', async () => {
    const { onLeaveWithoutSaving, onStay } = setup({ leaving: true, itemType: 'template' });
    expect(await screen.findByText(/write the template name first/i)).toBeTruthy();
    fireEvent.click(screen.getByText('Leave without saving'));
    expect(onLeaveWithoutSaving).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Stay'));
    expect(onStay).toHaveBeenCalledTimes(1);
  });
});
