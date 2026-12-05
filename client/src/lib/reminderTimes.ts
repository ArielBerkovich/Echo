export function reminderTime(preset: string, now = new Date()) {
  const date = new Date(now);
  if (preset === "minutes") date.setTime(date.getTime() + 30 * 60_000);
  else if (preset === "tomorrow") { date.setDate(date.getDate() + 1); date.setHours(9, 0, 0, 0); }
  else { date.setDate(date.getDate() + 7); date.setHours(9, 0, 0, 0); }
  return date;
}
export function localDateTime(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
