mod bootstrap;

fn main() {
    lumina_config::apply_env();
    bootstrap::run();
}
