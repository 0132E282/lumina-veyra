mod bootstrap;
mod google;

fn main() {
    lumina_config::apply_env();
    bootstrap::run();
}
