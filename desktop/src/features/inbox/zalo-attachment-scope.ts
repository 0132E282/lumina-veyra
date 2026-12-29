export function isZaloPopupAccountActive(owner: string | null = null, selected: string | null = null): boolean {
  return !!owner && !!selected && owner === selected;
}

/** The current attachment map belongs only to the selected Zalo account. */
export function scopedZaloAttachment<T>(
  attachments: Record<string, T>,
  ownerAccount: string | null = null,
  selectedAccount: string | null = null,
  key: string,
) {
  if (!isZaloPopupAccountActive(ownerAccount, selectedAccount)) return null;
  return attachments[key] ?? null;
}
