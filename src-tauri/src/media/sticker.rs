// Zalo may deliver a grid of square frames instead of an animated WebP.
// Convert once for the normal image preview, viewer and local preview cache.
pub fn animate(bytes: &[u8], frames: u32, duration: u32) -> Option<Vec<u8>> {
    if !(2..=120).contains(&frames) {
        return None;
    }
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let length = reader.output_buffer_size()?;
    if length > 24 * 1024 * 1024 || reader.info().animation_control.is_some() {
        return None;
    }
    let mut pixels = vec![0; length];
    let meta = reader.next_frame(&mut pixels).ok()?;
    let (w, h) = (meta.width as usize, meta.height as usize);
    let side = (1..=512)
        .rev()
        .find(|&n| w % n == 0 && h % n == 0 && (w / n) * (h / n) == frames as usize)?;
    let cols = w / side;
    let stride = meta.line_size;
    let size = side * meta.color_type.samples();
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, side as u32, side as u32);
    encoder.set_color(meta.color_type);
    encoder.set_depth(meta.bit_depth);
    encoder.set_animated(frames, 0).ok()?;
    let delay = match duration {
        0 => 100,
        1..=300 => duration,
        _ => duration / frames,
    };
    encoder
        .set_frame_delay(delay.clamp(25, 1000) as u16, 1000)
        .ok()?;
    let mut writer = encoder.write_header().ok()?;
    let mut frame = Vec::with_capacity(size * side);
    for i in 0..frames as usize {
        frame.clear();
        let start = i / cols * side * stride + i % cols * size;
        for y in 0..side {
            let offset = start + y * stride;
            frame.extend_from_slice(pixels.get(offset..offset + size)?);
        }
        writer.write_image_data(&frame).ok()?;
    }
    writer.finish().ok()?;
    (out.len() <= 1_048_576).then_some(out)
}

#[test]
fn renders_both_frames_in_order() {
    let mut sprite = Vec::new();
    let encoder = png::Encoder::new(&mut sprite, 2, 1);
    let mut writer = encoder.write_header().unwrap();
    writer.write_image_data(&[42, 77]).unwrap();
    writer.finish().unwrap();
    assert!(animate(&sprite, 3, 100).is_none());
    let image = animate(&sprite, 2, 100).unwrap();
    let mut reader = png::Decoder::new(std::io::Cursor::new(image))
        .read_info()
        .unwrap();
    assert_eq!(reader.info().animation_control.unwrap().num_frames, 2);
    for value in [42, 77] {
        let mut buf = [0];
        reader.next_frame(&mut buf).unwrap();
        assert_eq!(buf, [value]);
    }
}
#[tauri::command]
pub async fn sticker_png(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Dữ liệu sticker không hợp lệ.".into());
    };
    if bytes.len() != lumina_sticker::BYTES {
        return Err("Kích thước sticker không hợp lệ.".into());
    }
    let frame = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || lumina_sticker::encode(&frame))
        .await
        .map_err(|_| "Không xử lý được sticker.")?
        .map(tauri::ipc::Response::new)
        .map_err(|_| "Không tạo được sticker.".into())
}
