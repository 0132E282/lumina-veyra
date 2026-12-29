//! Account slot identifiers accepted by the various connectors.

pub fn hex_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub fn lowercase_hex_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn legacy_or_lowercase_id(id: &str) -> bool {
    id == "default" || lowercase_hex_id(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connectors_keep_their_legacy_and_case_policies() {
        let cases = [
            ("0123456789abcdef0123456789abcdef", [true, true, true]),
            ("0123456789abcdef0123456789abcdeF", [true, false, false]),
            ("default", [false, false, true]),
            ("DEFAULT", [false; 3]),
            ("0123456789abcdef0123456789abcde", [false; 3]),
            ("0123456789abcdef0123456789abcdef0", [false; 3]),
            ("0123456789abcdef0123456789abcdeg", [false; 3]),
            ("é123456789abcdef0123456789abcde", [false; 3]),
            ("", [false; 3]),
        ];
        for (id, expected) in cases {
            assert_eq!(
                [hex_id(id), lowercase_hex_id(id), legacy_or_lowercase_id(id)],
                expected
            );
        }
    }
}
