//! `lumina google …` and `lumina mcp serve`.
use lumina_application::google::{auth, bridge};
use std::io;

const USAGE: &str = "Usage: lumina google <connect|accounts|enable <email> <service>...|check [email]|disconnect <email>> | lumina mcp serve [email]";

fn account_line(account: &lumina_application::google::Account) -> String {
    format!("{} · {} quyền", account.email, account.scopes.len())
}

/// The account's subject id, looked up by email or id.
fn find_sub(wanted: Option<&str>) -> Result<String, String> {
    let wanted = wanted.ok_or(USAGE)?;
    auth::accounts()?
        .into_iter()
        .find(|account| account.email == wanted || account.sub == wanted)
        .map(|account| account.sub)
        .ok_or_else(|| "Không có tài khoản Google này.".to_owned())
}

async fn dispatch(args: &[&str]) -> Result<(), String> {
    match args {
        ["google", "connect"] => println!("Đã kết nối {}", account_line(&auth::connect().await?)),
        ["google", "accounts"] => auth::accounts()?
            .iter()
            .for_each(|account| println!("{}", account_line(account))),
        ["google", "enable", email, services @ ..] => {
            let services: Vec<String> = services.iter().map(|s| (*s).to_owned()).collect();
            let account = auth::enable(&find_sub(Some(email))?, &services).await?;
            println!("Đã bật cho {}", account_line(&account))
        }
        ["google", "check", rest @ ..] => bridge::check(rest.first().copied())
            .await?
            .iter()
            .for_each(|line| println!("{line}")),
        ["google", "disconnect", rest @ ..] => {
            auth::disconnect(&find_sub(rest.first().copied())?).await?
        }
        // stdout is the MCP protocol here: print nothing else.
        ["mcp", "agent-reach"] => lumina_application::agent_reach::serve().await?,
        ["mcp", "serve", rest @ ..] => bridge::serve(rest.first().copied()).await?,
        _ => return Err(USAGE.to_owned()),
    }
    Ok(())
}

pub(crate) fn run(args: &[String]) -> io::Result<()> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    lumina_providers::cli::runtime()
        .block_on(dispatch(&args))
        .map_err(io::Error::other)
}
