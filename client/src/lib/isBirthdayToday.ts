export function isBirthdayToday(birthday: string | null | undefined, now = new Date()): boolean {
  if (!birthday || !/^\d{2}-\d{2}$/.test(birthday)) return false;
  const [month, day] = birthday.split("-").map(Number);
  const date = new Date(2000, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return false;
  return month === now.getMonth() + 1 && day === now.getDate();
}

export function ageOnLocalDate(
  birthday: string | null | undefined,
  birthYear: number | null | undefined,
  now = new Date(),
): number | null {
  if (!isValidBirthday(birthday) || !Number.isInteger(birthYear) || birthYear! < 1000 || birthYear! > now.getFullYear()) {
    return null;
  }
  const today = String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
  if (birthYear === now.getFullYear() && birthday! > today) return null;
  return now.getFullYear() - birthYear! - Number(today < birthday!);
}

function isValidBirthday(birthday: string | null | undefined): birthday is string {
  if (!birthday || !/^\d{2}-\d{2}$/.test(birthday)) return false;
  const [month, day] = birthday.split("-").map(Number);
  const date = new Date(2000, month - 1, day);
  return date.getMonth() === month - 1 && date.getDate() === day;
}
