use std::{collections::BTreeMap, env, fmt::Write, fs, path::PathBuf};

fn constant_name(key: &str) -> String {
    assert!(
        key.starts_with(|c: char| c.is_ascii_lowercase())
            && key.bytes().all(|c| c.is_ascii_alphanumeric()),
        "expected a camelCase configuration key: {key}"
    );
    let mut name = String::new();
    for letter in key.chars() {
        if letter.is_ascii_uppercase() {
            name.push('_');
        }
        name.push(letter.to_ascii_uppercase());
    }
    name
}

fn generate(name: &str, text: &str, prefix: &str) {
    println!("cargo:rerun-if-changed=../../configs/{name}.toml");
    let entries: BTreeMap<String, String> = toml::from_str(text)
        .unwrap_or_else(|error| panic!("invalid {name} catalog: {error}"));
    let mut source = String::new();
    for (key, value) in entries {
        assert!(
            value.starts_with(prefix),
            "expected {prefix} for {name}.{key}"
        );
        writeln!(
            source,
            "pub const {}: &str = {value:?};",
            constant_name(&key)
        )
        .unwrap();
    }
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR"));
    fs::write(output.join(format!("{name}.rs")), source).expect("write generated constants");
}

fn main() {
    generate("urls", include_str!("../../configs/urls.toml"), "https://");
}
