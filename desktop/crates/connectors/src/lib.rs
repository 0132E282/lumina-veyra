//! Connector registry and the provider-agnostic contract harness.
//! No real provider is implemented here; `contracts` drives fake providers only.
pub mod contracts;
pub mod registry;
pub mod gmail;
pub mod facebook_page;
pub mod instagram;
pub mod tiktok;
pub mod youtube;
