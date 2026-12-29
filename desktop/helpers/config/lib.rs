//! Compiled configuration for the Lumina desktop native application.
include!(concat!(env!("OUT_DIR"), "/urls.rs"));

mod settings;
pub use settings::publishing_limits;
