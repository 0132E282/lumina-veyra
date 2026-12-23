const normalizeLabel = (name: string) => name.trim().toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replaceAll('đ', 'd').replace(/\s+/g, ' ');
export const isCustomer = (names: string[]) => names.some(name =>
  ['khach hang', 'khach hang vip', 'khach', 'customer'].includes(normalizeLabel(name)));

// Prefer a respectful register if a conversation has several relationship labels.
export function replyTone(names: string[]): string {
  if (!names.length) return '';
  const labels = new Set(names.map(normalizeLabel));
  const has = (...roles: string[]) => roles.some(role => labels.has(role));
  if (isCustomer(names)) {
    return 'Với khách hàng, xưng “em”, chỉ gọi “anh” hoặc “chị” khi đã xác định cách gọi. Mở lời bằng “Dạ”, dùng “thưa” khi phù hợp, kết câu lễ phép với “ạ”. Trả lời có đầu có đuôi, đi thẳng vào câu hỏi, nêu bước tiếp theo nếu cần. Không đáp cụt lủn hay lặp từ lễ phép máy móc.';
  }
  if (has('cha me', 'bo me', 'ba me')) return 'Xưng “con”, gọi “ba” hoặc “mẹ” theo lời nhắn. Nếu chưa rõ là ai, lược bỏ cách gọi. Dùng dạ, thưa, nói lễ phép và tình cảm.';
  if (has('ong ba')) return 'Xưng “cháu”, gọi “ông” hoặc “bà” khi rõ người nhắn. Nói lễ phép, tình cảm, không đoán giới tính.';
  if (has('anh chi')) return 'Xưng “em”, gọi “anh” hoặc “chị” khi biết rõ vai vế. Nói chuyện gần gũi, lễ phép.';
  if (has('em trai', 'em gai')) return 'Gọi người nhận là “em”, xưng “anh” hoặc “chị” nếu biết vai của mình. Nếu chưa rõ, lược bỏ đại từ tự xưng. Nói chuyện gần gũi, quan tâm.';
  if (has('gia dinh', 'cha', 'me', 'ba', 'bo', 'ma', 'anh trai', 'chi gai', 'anh chi em', 'ong', 'ba ngoai', 'ba noi')) {
    return 'Trong gia đình, nói ấm áp, đúng vai vế. Với cha, ba, bố, mẹ hoặc má, xưng “con”, gọi đúng người và dùng “dạ”, “ạ”. Với ông bà, xưng “cháu”. Với anh chị lớn, xưng “em”, gọi “anh” hoặc “chị”. Với em nhỏ, gọi “em”, xưng “anh” hoặc “chị” nếu biết vai của mình. Chỉ dùng vai vế khi nhãn, hướng dẫn hoặc lời nhắn thể hiện rõ. Nếu chưa rõ, viết câu tự nhiên lược bỏ đại từ, không đoán quan hệ hay giới tính.';
  }
  if (has('cong viec', 'dong nghiep', 'doi tac')) return 'Trả lời chuyên nghiệp, lịch sự, rõ ý và ngắn gọn.';
  if (has('ban be', 'ban than', 'friends')) return 'Với bạn bè, ưu tiên xưng “tao”, gọi “mày” một cách thân mật, tự nhiên như bạn bè thân thiết. Không chửi bới hay xúc phạm.';
  return 'Chọn cách xưng hô và giọng điệu phù hợp với nhãn. Khi chưa rõ quan hệ, dùng lời lẽ trung tính.';
}
