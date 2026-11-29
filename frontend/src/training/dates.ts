const pad = (value: number) => String(value).padStart(2, '0');

/** Accepts 'YYYY-MM-DD' (or a longer ISO text) and gives the local date at midnight. */
const parse = (value: string | Date) => {
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day);
};

export const toDateStr = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const todayStr = () => toDateStr(new Date());

export const addDays = (value: string, days: number) => {
  const date = parse(value);
  date.setDate(date.getDate() + days);
  return toDateStr(date);
};

export const daysUntil = (value: string) => Math.round((parse(value).getTime() - parse(todayStr()).getTime()) / 86400000);

export const formatDate = (value?: string | null) =>
  value ? parse(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';

export const formatDateTime = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

export const daysLeftLabel = (value: string) => {
  const days = daysUntil(value);
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 0) return 'Due today';
  return `${days}d left`;
};
