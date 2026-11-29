import dayjs from 'dayjs';
import { DEFAULT_DUE_DAYS, defaultDueDatePickerValue, defaultDueIso } from '../defaultDueDate';

describe('default due date (3 days from today)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 10, 7, 9, 30, 0)); // 7 Nov 2026, local time
  });
  afterEach(() => jest.useRealTimers());

  test('is three days', () => {
    expect(DEFAULT_DUE_DAYS).toBe(3);
  });

  test('the text form is the date three days from today at 17:00', () => {
    expect(defaultDueIso()).toBe('2026-11-10T17:00:00');
  });

  test('the date-picker form is a dayjs object three days from today', () => {
    const value = defaultDueDatePickerValue();
    expect(dayjs.isDayjs(value)).toBe(true);
    expect(value.format('YYYY-MM-DD')).toBe('2026-11-10');
  });

  test('rolls over the month end', () => {
    jest.setSystemTime(new Date(2026, 10, 29, 23, 0, 0)); // 29 Nov -> 2 Dec
    expect(defaultDueIso()).toBe('2026-12-02T17:00:00');
  });
});
