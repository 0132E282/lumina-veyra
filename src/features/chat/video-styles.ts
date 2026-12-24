/** Phong cách video: tên hiện cho người dùng và chỉ dẫn mỹ thuật gửi cho agent dựng cảnh (Remotion). Lưu tên vào project.style. */
export interface VideoStyle {
  id: string;
  label: string;
  direction: string;
}

export const VIDEO_STYLES: VideoStyle[] = [
  {
    id: '3d',
    label: 'Hoạt hình 3D',
    direction:
      'Cảnh 3D thật bằng Three.js (dùng bộ kit.tsx): nhân vật bo tròn đáng yêu, màu pastel, ánh sáng mềm, bóng đổ, camera chuyển động nhẹ.',
  },
  {
    id: '2d',
    label: 'Hoạt hình 2D',
    direction:
      'Hoạt hình 2D phẳng kiểu phim hoạt hình thiếu nhi: nhân vật và vật thể vẽ bằng SVG nhiều lớp, nét viền dày đều màu đậm, màu tươi phẳng có một tông bóng, mắt to bóng, má hồng, nền trời gradient nhiều lớp đồi/cây/mây, chuyển động spring có squash & stretch, không dùng 3D. HTML/CSS/SVG.',
  },
  {
    id: 'classic',
    label: 'Phim cổ điển',
    direction:
      'Phim điện ảnh cổ điển: tỉ lệ rạp có dải đen trên dưới (letterbox), tông nâu ấm/sepia, hạt phim (film grain bằng nhiễu SVG feTurbulence), vignette tối góc, ánh sáng một hướng kịch tính, zoom rất chậm, tiêu đề chữ có chân (serif) mảnh. Có thể dùng HTML/CSS/SVG, không bắt buộc 3D.',
  },
  {
    id: 'anniversary',
    label: 'Ngày kỷ niệm',
    direction:
      'Thiệp/album kỷ niệm cổ điển: nền giấy kem, viền hoa văn dây leo vẽ bằng SVG, ảnh/khung polaroid hơi nghiêng, chữ viết tay (font script hệ thống), lá và hoa nhỏ rơi nhẹ, ánh sáng ấm. HTML/CSS/SVG.',
  },
  {
    id: 'eighties',
    label: 'Video nhạc thập niên 80',
    direction:
      'Synthwave thập niên 80: nền tím-hồng gradient, lưới phối cảnh neon chạy về phía chân trời (CSS/SVG), mặt trời sọc, chữ neon phát sáng (text-shadow nhiều lớp), nhiễu VHS và tách kênh màu nhẹ, đèn sân khấu quét. HTML/CSS/SVG.',
  },
  {
    id: 'comic',
    label: 'Truyện tranh',
    direction:
      'Truyện tranh Mỹ: bố cục nhiều ô (panel) viền đen dày, chấm bi halftone, màu phẳng rực, nét viền đậm, bong bóng thoại và hiệu ứng chữ nổ (BAM!, ZOOM!) xuất hiện bằng spring, các ô lần lượt trượt vào. HTML/CSS/SVG.',
  },
  {
    id: 'collage',
    label: 'Đoạn phim ghép cảnh',
    direction:
      'Ghép cảnh dạng scrapbook/bưu thiếp: các mảnh ảnh cắt, tem, băng dính, ghim và ghi chú giấy xếp chồng trên mặt bàn gỗ/giấy; từng mảnh bay vào và lắc nhẹ, bóng đổ dưới giấy. HTML/CSS/SVG.',
  },
  {
    id: 'glow',
    label: 'Phim cháy sáng',
    direction:
      'Phim cháy sáng (light leak): quá sáng ở mép, vệt sáng cam-đỏ-vàng trôi qua, bokeh mờ, flare ống kính, bóng người/đối tượng ngược sáng, hạt phim; nhịp chậm, mơ màng. HTML/CSS/SVG với gradient và mix-blend-mode.',
  },
  {
    id: 'kaleidoscope',
    label: 'Kính vạn hoa',
    direction:
      'Kính vạn hoa: hoa văn đối xứng xoay nhiều múi (6–12 múi) từ cùng một hình, màu rực chuyển dần, nhịp xoay và nở ra theo thời gian, chủ thể ở giữa. SVG với phép xoay lặp (rotate) và mix-blend-mode.',
  },
  {
    id: 'storybook',
    label: 'Sách truyện',
    direction:
      'Trang sách tranh vẽ tay: hai trang mở ra, màu nước/bút chì mềm, cây rừng và nhân vật nhỏ dễ thương, chữ kể chuyện ở góc trang, lật trang bằng xoay 3D CSS, hạt bụi/đom đóm lấp lánh. HTML/CSS/SVG.',
  },
  {
    id: 'game',
    label: 'Trò chơi điện tử',
    direction:
      'Cảnh trò chơi điện tử: giao diện HUD (thanh máu, điểm, minimap), bảng chọn nhân vật, hiệu ứng pixel hoặc anime bóng đổ, chữ kiểu game, rung màn hình khi va chạm, hạt hiệu ứng. HTML/CSS/SVG (hoặc 3D nếu hợp).',
  },
  {
    id: 'invite',
    label: 'Lời mời dự tiệc',
    direction:
      'Thiệp mời mở ra: phong bì và lá thư giấy sần, dấu sáp, dây ruy băng, nhân vật dễ thương ló ra, bóng bay, hoa giấy rơi; thư trượt ra và mở bằng xoay 3D CSS, chữ thư pháp. HTML/CSS/SVG.',
  },
  {
    id: 'science',
    label: 'Khái niệm khoa học',
    direction:
      'Minh họa khoa học: nền tối có lưới không gian-thời gian cong, hành tinh/quỹ đạo phát sáng, sơ đồ vẽ nét neon xanh, chú thích hiện dần, người dẫn là nhân vật đơn giản chỉ vào sơ đồ. SVG/Three.js nhẹ.',
  },
  {
    id: 'product',
    label: 'Trưng bày sản phẩm',
    direction:
      'Quảng cáo sản phẩm: sản phẩm đặt giữa bàn xoay (turntable), nền studio mềm, ánh sáng viền và phản chiếu nhẹ, camera quay chậm quanh sản phẩm, chữ đặc điểm hiện từng dòng sang trọng. Three.js với vật liệu vật lý (MeshPhysicalMaterial) hoặc HTML/CSS.',
  },
  {
    id: 'laser',
    label: 'Mắt laser',
    direction:
      'Siêu anh hùng mắt laser: chủ thể nhân vật dạng minh họa nhìn thẳng, hai tia laser đỏ-cam phát sáng (SVG đường dày có blur và mix-blend-mode screen), tia nổ, tia sét nhỏ và tia lửa bắn ra, nền tối, rung màn hình khi bắn, màu đỏ rực tương phản. HTML/CSS/SVG.',
  },
  {
    id: 'meme',
    label: 'Biến tôi thành meme',
    direction:
      "Meme mạng xã hội: chữ Impact trắng viền đen to ở trên và dưới khung, nhân vật biểu cảm cường điệu phóng to bất ngờ (zoom giật), hiệu ứng 'deep fried' nhẹ, biểu tượng emoji bay, nhịp cắt nhanh hài hước, rung và âm thanh giả bằng chữ (BOOM). HTML/CSS/SVG.",
  },
  {
    id: 'chalk',
    label: 'Màu phấn tự do',
    direction:
      'Bảng đen và màu phấn: nét vẽ phấn tay (SVG stroke-dasharray để nét tự vẽ ra theo thời gian), chữ viết phấn, nền bảng xanh đậm có vết lau, bụi phấn, hình minh họa đơn giản tô màu phấn; mọi thứ được vẽ ra dần dần. SVG.',
  },
  {
    id: '8bit',
    label: 'Cuộc phiêu lưu 8 bit',
    direction:
      'Game 8 bit: đồ họa pixel (dùng image-rendering: pixelated hoặc vẽ ô vuông), bảng màu ít màu, nhân vật pixel đi qua thành phố neon cuộn ngang (parallax nhiều lớp), chữ pixel, điểm số/xu bay lên, âm thanh giả bằng chữ (PING!). HTML/CSS/SVG.',
  },
  {
    id: 'vlog',
    label: 'Vlog phá cách',
    direction:
      "Vlog đường phố phá cách: khung như quay bằng điện thoại, chuyển cảnh nhanh, nhãn chữ dạng dán 'On the move' kèm emoji, mũi tên vẽ tay, nhịp cắt theo beat, thanh thời gian và biểu tượng REC, màu tươi sáng, rung tay nhẹ. HTML/CSS/SVG.",
  },
  {
    id: 'noir',
    label: 'Phim đen',
    direction:
      'Phim đen (film noir): trắng đen tương phản cao, bóng đổ dài qua rèm cửa (sọc sáng-tối), khói và mưa, nhân vật mũ phớt áo măng tô dạng bóng đen, đèn neon chữ nhấp nháy, độc thoại chữ phụ đề, hạt phim và vignette nặng. HTML/CSS/SVG.',
  },
  {
    id: 'y2k',
    label: 'Hình dán Y2K',
    direction:
      'Thẩm mỹ Y2K: nền gradient hồng-tím-xanh bạc, hình dán lấp lánh (ngôi sao, trái tim, hành tinh, con trỏ chuột, cửa sổ Windows cũ) dán lên nhân vật với viền trắng dày, hiệu ứng chrome, glitter, chữ bong bóng. HTML/CSS/SVG.',
  },
  {
    id: 'talkingpet',
    label: 'Thú cưng biết nói',
    direction:
      'Thú cưng biết nói: con vật minh họa dễ thương ngồi trong phòng khách ấm cúng, miệng mở khép theo nhịp lời thoại (Smile open trong kit hoặc SVG), bong bóng thoại/phụ đề lớn, tai và đuôi cử động, cảnh phim ngắn hài hước. Có thể 3D bằng kit hoặc 2D SVG.',
  },
  {
    id: 'papercut',
    label: 'Nghệ thuật cắt giấy',
    direction:
      'Nghệ thuật cắt giấy: nhiều lớp giấy màu xếp chồng với bóng đổ giữa các lớp (box-shadow/drop-shadow) tạo chiều sâu, mép giấy hơi răng cưa, chữ cắt từ giấy báo, các lớp trượt/parallax khi camera quét ngang. SVG/CSS.',
  },
  {
    id: 'card3d',
    label: 'Thiệp 3D',
    direction:
      'Thiệp pop-up 3D: tấm thiệp mở ra, hoa giấy, sao và chữ nổi khối đứng lên từ trang thiệp, bóng đổ mềm, giấy có độ dày; camera nghiêng nhìn từ trên xuống. Three.js (ExtrudeGeometry/BoxGeometry giấy) hoặc CSS 3D transform.',
  },
  {
    id: 'scrapbook',
    label: 'Sổ lưu niệm',
    direction:
      'Sổ lưu niệm: ảnh chân dung cắt viền trắng dán lên nền giấy tối, vết băng keo, nét vẽ tay, ghi chú giấy vàng, chữ cắt từ tạp chí, mỗi mảnh dán vào bằng spring kèm lắc nhẹ. HTML/CSS/SVG.',
  },
  {
    id: 'anime',
    label: 'Hoạt hình Nhật Bản',
    direction:
      'Anime Nhật Bản: nhân vật mắt to nét sạch, tô bóng cel-shading hai tông, tóc bay theo gió, đường tốc độ (speed lines), nền graffiti hoặc thành phố hoàng hôn, chữ katakana trang trí, hiệu ứng ánh sáng mắt. SVG/CSS (hoặc Three.js với MeshToonMaterial).',
  },
  {
    id: 'plush',
    label: 'Thế giới nhồi bông',
    direction:
      'Thế giới nhồi bông/len nỉ: nhân vật như đồ chơi bông có đường khâu viền, chất liệu vải mềm có vân sợi, mắt cúc, nền khối gỗ xếp hình nhiều màu, chuyển động stop-motion giật nhẹ (cập nhật mỗi 2–3 frame). Three.js (kit) hoặc SVG.',
  },
  {
    id: 'analyze',
    label: 'Phân tích tôi',
    direction:
      'Phân tích nhân vật dạng hồ sơ: chân dung giữa khung, các nhãn tính cách và biểu đồ radar/thanh chỉ số hiện dần quanh nhân vật, đường chỉ dẫn nối tới nhãn, giao diện dữ liệu mờ kính (glassmorphism), bối cảnh phố đông mờ phía sau. HTML/CSS/SVG.',
  },
  {
    id: 'career',
    label: 'Ngày hội hướng nghiệp',
    direction:
      'Hướng nghiệp: các nhân vật mặc đồng phục nghề nghiệp (kỹ thuật viên, bác sĩ, kỹ sư, đầu bếp) trong môi trường làm việc sáng sủa, nhãn chức danh dạng băng rôn dán trên từng người, chuyển cảnh từng nghề bằng thẻ trượt, tông trắng-xanh sạch sẽ. HTML/CSS/SVG.',
  },
  {
    id: 'pixelfx',
    label: 'Hiệu ứng pixel',
    direction:
      'Hiệu ứng pixel: thành phố/cảnh thật dần vỡ thành ô pixel rồi ráp lại, nhân vật game pixel chạy qua, biển hiệu và biểu tượng pixel nổi, chữ ô vuông, màu bão hòa. HTML/CSS/SVG (dùng nhiều ô vuông có thứ tự xuất hiện).',
  },
  {
    id: 'photobooth360',
    label: 'Buồng chụp ảnh 360',
    direction:
      'Camera quay 360 độ quanh chủ thể: chủ thể đứng giữa, nền sự kiện đèn bokeh, camera orbit trọn vòng với hiệu ứng làm mờ chuyển động, đèn flash chụp ảnh và vệt sáng. Three.js orbit (kit) với bokeh bằng các quả cầu phát sáng.',
  },
  {
    id: 'history',
    label: 'Hoà cùng dòng lịch sử',
    direction:
      'Hòa vào lịch sử: nhân vật hiện đại đứng giữa cảnh thành cổ/đấu trường La Mã, tông màu đất nung và cờ phấp phới, camera bay từ trên cao hạ xuống, bụi và ánh nắng chiều, bảng chú thích năm tháng chạy chữ. Three.js đơn giản hoặc SVG nhiều lớp.',
  },
  {
    id: 'reverse',
    label: 'Hiệu ứng hình vẽ ngược ngoặc',
    direction:
      'Hình vẽ tay đóng khung ngược ngoặc: nét bút vẽ tay (SVG stroke animation) tô quanh người/vật như vương miện, mũi tên, vòng tròn, gạch chân; hình vẽ hiện ra rồi biến mất theo nhịp; nền ảnh/cảnh tự nhiên phía sau. SVG.',
  },
  {
    id: 'tutorial',
    label: 'Hướng dẫn từng bước',
    direction:
      'Video hướng dẫn: bố cục sạch, mỗi bước là một thẻ đánh số lớn (1, 2, 3…) với tiêu đề ngắn, minh họa đơn giản, mũi tên và vòng khoanh nhấn mạnh, thanh tiến độ phía trên, nền không gian nội thất sáng. HTML/CSS/SVG.',
  },
  {
    id: 'clone',
    label: 'Nhân bản',
    direction:
      'Nhân bản: cùng một nhân vật xuất hiện nhiều bản (3–5) với động tác lệch nhau vài frame, xếp thành hàng đồng bộ rồi hợp nhất, tông màu bệt rực (hồng/cam/trắng) với bóng đổ gắt, chuyển động nhảy múa nhịp nhàng. SVG/CSS hoặc Three.js (nhân bản group).',
  },
];

/** Phông chữ hệ thống có dấu tiếng Việt (có sẵn trên máy, không cần tải). */
export const VIDEO_FONTS = [
  'Arial Rounded MT Bold',
  'Avenir Next',
  'Helvetica Neue',
  'Trebuchet MS',
  'Verdana',
  'Tahoma',
  'Georgia',
  'Palatino',
  'Times New Roman',
  'Courier New',
];
export const validFont = (font?: string | null): font is string => !!font && VIDEO_FONTS.includes(font);

export const styleByLabel = (label?: string | null): VideoStyle | undefined =>
  VIDEO_STYLES.find((style) => style.label === label);

/** Nội dung chỉ dẫn gửi cho agent: tên phong cách + cách dựng. Rỗng nếu chưa chọn phong cách có sẵn (dùng nguyên chữ người dùng nhập). */
export function styleDirection(label?: string | null): string {
  if (!label) return '';
  const found = styleByLabel(label);
  return found ? `${found.label}: ${found.direction}` : label;
}

/** Tìm phong cách được nhắc trong câu trả lời của AI (dòng "PHONG CÁCH: tên"). */
export function parseStyle(text: string): VideoStyle | undefined {
  const line = text
    .match(/(?:^|\n)\s*(?:\*\*)?PHONG CÁCH(?:\*\*)?\s*:\s*(?:\*\*)?([^\n*]+)/i)?.[1]
    ?.trim()
    .toLowerCase();
  return line ? VIDEO_STYLES.find((style) => line.includes(style.label.toLowerCase())) : undefined;
}

/** Hình xem trước mỗi phong cách (không cần ảnh ngoài): biểu tượng + dải màu đặc trưng. */
export const STYLE_LOOK: Record<string, { emoji: string; from: string; to: string }> = {
  '3d': { emoji: '🐝', from: '#4ea8ff', to: '#8fd36f' },
  '2d': { emoji: '🎨', from: '#ffd23f', to: '#ff8fa8' },
  classic: { emoji: '🎞️', from: '#6b4a2b', to: '#1c1209' },
  anniversary: { emoji: '💐', from: '#f3e7cf', to: '#c9a77a' },
  eighties: { emoji: '🕹️', from: '#ff2e9a', to: '#2a1b7a' },
  comic: { emoji: '💥', from: '#ffd23f', to: '#e5322d' },
  collage: { emoji: '📮', from: '#c8a27a', to: '#5a7d8c' },
  glow: { emoji: '🌅', from: '#ff7a2a', to: '#3a0f0a' },
  kaleidoscope: { emoji: '🔮', from: '#7a3cff', to: '#00c2ff' },
  storybook: { emoji: '📖', from: '#7fc08a', to: '#e9d9a8' },
  game: { emoji: '🎮', from: '#00e0c6', to: '#2a1f5a' },
  invite: { emoji: '💌', from: '#2f6f5e', to: '#f0e2c4' },
  science: { emoji: '🪐', from: '#0a2a5a', to: '#00d0ff' },
  product: { emoji: '🏺', from: '#e7d9c4', to: '#8a6f4e' },
  laser: { emoji: '⚡', from: '#ff2a2a', to: '#2a0508' },
  meme: { emoji: '😂', from: '#ffffff', to: '#555555' },
  chalk: { emoji: '🖍️', from: '#1f3b34', to: '#3d6b5e' },
  '8bit': { emoji: '👾', from: '#6a2cff', to: '#00e0ff' },
  vlog: { emoji: '📱', from: '#ffb400', to: '#2e6df5' },
  noir: { emoji: '🕵️', from: '#f2f2f2', to: '#0b0b0b' },
  y2k: { emoji: '💿', from: '#ff9ad5', to: '#9ad7ff' },
  talkingpet: { emoji: '🐶', from: '#ffd9a8', to: '#8fb6a0' },
  papercut: { emoji: '✂️', from: '#ff7a6b', to: '#2f8f9a' },
  card3d: { emoji: '🎉', from: '#ffb3c7', to: '#ffe9a8' },
  scrapbook: { emoji: '📎', from: '#2b2330', to: '#d9c28a' },
  anime: { emoji: '🌸', from: '#ff8fb8', to: '#3a6bff' },
  plush: { emoji: '🧸', from: '#d9a86c', to: '#7fb6d9' },
  analyze: { emoji: '📊', from: '#3b5bdb', to: '#9be7ff' },
  career: { emoji: '🧑‍🔬', from: '#e6f3ff', to: '#5aa0d8' },
  pixelfx: { emoji: '🟦', from: '#ff5ad1', to: '#2b6bff' },
  photobooth360: { emoji: '🔄', from: '#ffcf5a', to: '#4b2a7a' },
  history: { emoji: '🏛️', from: '#d8a05a', to: '#6a3b22' },
  reverse: { emoji: '✍️', from: '#ffe9a8', to: '#5aa06a' },
  tutorial: { emoji: '1️⃣', from: '#e8f1ff', to: '#a9c8f5' },
  clone: { emoji: '👯', from: '#ff6aa8', to: '#ffb36a' },
};
