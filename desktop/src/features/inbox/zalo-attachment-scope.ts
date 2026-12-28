export function isZaloPopupAccountActive(owner: string | null | undefined, selected: string | null | undefined): boolean {
  return !!owner && !!selected && owner === selected;
}

/** The current attachment map belongs only to the selected Zalo account. */
export function scopedZaloAttachment<T>(
  attachments: Record<string, T>,
  ownerAccount: string | null | undefined,
  selectedAccount: string | null | undefined,
  key: string,
): T | undefined {
  return isZaloPopupAccountActive(ownerAccount, selectedAccount) ? attachments[key] : undefined;
}
