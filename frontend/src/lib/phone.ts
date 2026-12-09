/** Маска ввода телефона: «+7 900 000-00-41». */
export function formatPhoneInput(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("8")) digits = "7" + digits.slice(1);
  if (!digits.startsWith("7")) digits = "7" + digits;
  digits = digits.slice(0, 11);
  const n = digits.slice(1);
  let out = "+7";
  if (n.length > 0) out += " " + n.slice(0, 3);
  if (n.length > 3) out += " " + n.slice(3, 6);
  if (n.length > 6) out += "-" + n.slice(6, 8);
  if (n.length > 8) out += "-" + n.slice(8, 10);
  return out;
}

export function isCompletePhone(value: string): boolean {
  return value.replace(/\D/g, "").length === 11;
}
