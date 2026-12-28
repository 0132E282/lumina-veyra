//! Local RGBA to sticker conversion. No account data or disk access.
pub const SIDE: usize = 192;
pub const BYTES: usize = SIDE * SIDE * 4;

pub fn encode(rgba: &[u8]) -> Result<Vec<u8>, png::EncodingError> {
    if rgba.len() != BYTES {
        return Err(
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Invalid sticker size").into(),
        );
    }
    let mut out = Vec::with_capacity(24 * 1024);
    let mut encoder = png::Encoder::new(&mut out, SIDE as u32, SIDE as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder.write_header()?.write_image_data(rgba)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip_alpha_and_reject_invalid_frames() {
        assert!(encode(&[0; 12]).is_err());
        let mut pixels = vec![0; BYTES];
        pixels[..4].copy_from_slice(&[120, 30, 200, 128]);
        let mut reader = png::Decoder::new(std::io::Cursor::new(encode(&pixels).unwrap()))
            .read_info()
            .unwrap();
        let mut data = vec![0; BYTES];
        reader.next_frame(&mut data).unwrap();
        assert_eq!(data, pixels);
    }
}
