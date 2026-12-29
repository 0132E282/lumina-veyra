use crate::routes::commands::dispatch;
use lumina_protocol::response_error;
use lumina_protocol::Request;
use std::io::{self, BufRead, Write};

pub fn run() -> io::Result<()> {
    serve_json_lines(io::stdin().lock(), io::BufWriter::new(io::stdout().lock()))
}

pub(super) fn serve_json_lines(input: impl BufRead, mut stdout: impl Write) -> io::Result<()> {
    for line in input.lines() {
        let response = match line {
            Ok(line) if line.trim().is_empty() => continue,
            Ok(line) => match serde_json::from_str::<Request>(&line) {
                Ok(request) => dispatch(request),
                Err(_) => response_error(
                    "unknown".to_owned(),
                    "INVALID_INPUT",
                    "Request JSON không hợp lệ.",
                ),
            },
            Err(error) => return Err(error),
        };
        serde_json::to_writer(&mut stdout, &response)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
    Ok(())
}
