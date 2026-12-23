#[tokio::main]
async fn main() {
    if let Err(error) = lumina_veyra_desktop_lib::run_zalo_web().await { eprintln!("{error}"); std::process::exit(1); }
}
