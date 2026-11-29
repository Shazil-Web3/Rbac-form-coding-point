import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useDirectApprovalWarning } from '../DirectApprovalWarning';

// A tiny screen that uses the hook the way the real pages do.
function Harness({ isDirectApproval, onSubmit, itemType = 'template' }) {
  const { guardDirectApproval, directApprovalWarning } = useDirectApprovalWarning(itemType);
  return (
    <div>
      <button onClick={() => guardDirectApproval(isDirectApproval, onSubmit)}>submit</button>
      {directApprovalWarning}
    </div>
  );
}

describe('direct approval warning', () => {
  test('submits straight away when it is not a direct approval', () => {
    const onSubmit = jest.fn();
    render(<Harness isDirectApproval={false} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByText('submit'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('a direct approval asks first, and only proceeds after "Proceed"', async () => {
    const onSubmit = jest.fn();
    render(<Harness isDirectApproval onSubmit={onSubmit} itemType="document" />);
    fireEvent.click(screen.getByText('submit'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(await screen.findByText(/directly for approval/i)).toBeTruthy();
    expect(screen.getByText(/This document/i)).toBeTruthy();
    fireEvent.click(screen.getByText('Proceed'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  test('"Go Back" does not submit', async () => {
    const onSubmit = jest.fn();
    render(<Harness isDirectApproval onSubmit={onSubmit} />);
    fireEvent.click(screen.getByText('submit'));
    fireEvent.click(await screen.findByText('Go Back'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
