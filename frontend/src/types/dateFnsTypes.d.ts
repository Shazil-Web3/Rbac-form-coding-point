// Hand-written types for the date-fns functions this app uses.
// date-fns 4's own type files import with ".ts" extensions, which TypeScript 4.9 (the version
// react-scripts 5 supports) cannot read, so every date-fns import would end up untyped or broken.
// An ambient declaration like this one takes priority over the package's own types.
// When TypeScript is upgraded to 5+, delete this file and the real types are used again.
declare module 'date-fns' {
  type DateInput = Date | number | string;

  export function addDays(date: DateInput, amount: number): Date;
  export function addMonths(date: DateInput, amount: number): Date;
  export function differenceInCalendarDays(dateLeft: DateInput, dateRight: DateInput): number;
  export function eachDayOfInterval(interval: { start: DateInput; end: DateInput }): Date[];
  export function endOfMonth(date: DateInput): Date;
  export function endOfWeek(date: DateInput, options?: { weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6 }): Date;
  export function format(date: DateInput, formatString: string): string;
  export function isSameDay(dateLeft: DateInput, dateRight: DateInput): boolean;
  export function isToday(date: DateInput): boolean;
  export function isWeekend(date: DateInput): boolean;
  export function startOfDay(date: DateInput): Date;
  export function startOfMonth(date: DateInput): Date;
  export function startOfWeek(date: DateInput, options?: { weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6 }): Date;
}
