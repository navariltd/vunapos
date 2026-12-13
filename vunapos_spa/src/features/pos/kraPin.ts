/** Only plain tokens: never extract personal identifiers from arbitrary QR URLs. */
export function kraPin(value: string | null | undefined): string | null {
  const token = value?.trim().toUpperCase() || "";
  return /^[A-Z][0-9]{9}[A-Z]$/.test(token) ? token : null;
}
