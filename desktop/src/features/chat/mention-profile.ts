export type MentionInfo = { name: string; place: string; id: string | null; image: string | null; group: boolean };
type Known = { id: string; name: string; owner: string; group: boolean; avatar?: string };

/** ID trên nền tảng lấy từ targetId dạng ["zalo", tài khoản, "user:<id>"]. */
function platformId(targetId: string | null) {
  try {
    const parts: unknown = JSON.parse(targetId ?? 'null');
    return Array.isArray(parts) && typeof parts[2] === 'string' ? parts[2].replace(/^(user|group):/, '') : null;
  } catch {
    return null;
  }
}

/** `reference` là "@Tên · Kênh · Tài khoản"; hội thoại đã ngắt kết nối vẫn hiện được tên và ID. */
export function mentionProfile(reference: string, targetId: string | null, sources: Known[]): MentionInfo {
  const [name = '', ...place] = reference.replace(/^@/, '').split(' · ');
  // Lượt cũ không lưu targetId: tìm theo đúng chữ “@Tên · Kênh · Tài khoản”.
  const source = sources.find((row) => (targetId ? row.id === targetId : '@' + row.name + ' · ' + row.owner === reference));
  return {
    name: source?.name ?? name,
    place: place.join(' · '),
    id: platformId(targetId ?? source?.id ?? null),
    image: source?.avatar ?? null,
    group: !!source?.group,
  };
}
