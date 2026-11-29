// Default due date for "Submit for Review" / "Submit for Approval": three days from today (client request).
// The user can still pick another date; this only fills the field so nobody has to choose one every time.
import moment from 'moment';
import dayjs from 'dayjs';

export const DEFAULT_DUE_DAYS = 3;

/**
 * For the screens whose antd DatePicker holds the date in a state. antd 5 pickers work with dayjs objects: a moment
 * object makes the calendar panel open on a wrong month with every day highlighted. (Those screens keep the value in a
 * state that is typed as a string but really holds the picker's dayjs object, so the value is typed the same way here.)
 */
export const defaultDueDatePickerValue = (): string => dayjs().add(DEFAULT_DUE_DAYS, 'day') as unknown as string;

/** For the screens whose date field works with text: "YYYY-MM-DDT17:00:00" (17:00 is the modal's default time). */
export const defaultDueIso = (): string => `${moment().add(DEFAULT_DUE_DAYS, 'days').format('YYYY-MM-DD')}T17:00:00`;
