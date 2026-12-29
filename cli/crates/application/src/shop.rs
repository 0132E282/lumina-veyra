//! Mua sắm bằng Trình duyệt Lumina: mỗi tài khoản một hồ sơ riêng, cửa sổ hiện để người dùng nhìn thấy.
//! App chỉ đọc chữ và nút trên trang, bấm và gõ theo lệnh; nút chốt đơn bị chặn trong `shop_page.js`.
use lumina_tools::web_profile;
use lumina_tools::web_profile::Event;
use lumina_tools::web_profile::Launch;
use lumina_tools::web_profile::Mode;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

const SCRIPT: &str = include_str!("shop_page.js");
/// Chờ sau một thao tác: mở trang mới lâu hơn bấm hay gõ tại chỗ.
const LOAD: Duration = Duration::from_millis(2000);
const SETTLE: Duration = Duration::from_millis(700);
const POLL: Duration = Duration::from_millis(150);
const WAIT: Duration = Duration::from_secs(8);

struct Shop {
    id: &'static str,
    channel: &'static str,
    home: &'static str,
    search: (&'static str, &'static str),
    hosts: &'static [&'static str],
}

fn shops() -> &'static [Shop; 6] {
    static SHOPS: std::sync::OnceLock<[Shop; 6]> = std::sync::OnceLock::new();
    SHOPS.get_or_init(|| {
        [
            Shop {
                id: "shopee",
                channel: "shop-shopee",
                home: lumina_config::urls().shopee_home.as_str(),
                search: (lumina_config::urls().shopee_search.as_str(), "keyword"),
                hosts: &["shopee.vn"],
            },
            Shop {
                id: "shopeefood",
                channel: "shop-shopeefood",
                home: lumina_config::urls().shopee_food_home.as_str(),
                search: (lumina_config::urls().shopee_food_search.as_str(), "q"),
                hosts: &["shopeefood.vn", "shopee.vn"],
            },
            Shop {
                id: "grab",
                channel: "shop-grab",
                home: lumina_config::urls().grab_food_home.as_str(),
                search: (lumina_config::urls().grab_food_search.as_str(), "search"),
                hosts: &["grab.com"],
            },
            Shop {
                id: "tiktokshop",
                channel: "shop-tiktokshop",
                home: lumina_config::urls().tiktok_shop_legacy.as_str(),
                search: (lumina_config::urls().tiktok_search.as_str(), "q"),
                hosts: &["tiktok.com"],
            },
            Shop {
                id: "lazada",
                channel: "shop-lazada",
                home: lumina_config::urls().lazada_home.as_str(),
                search: (lumina_config::urls().lazada_search.as_str(), "q"),
                hosts: &["lazada.vn"],
            },
            Shop {
                id: "tiki",
                channel: "shop-tiki",
                home: lumina_config::urls().tiki_home.as_str(),
                search: (lumina_config::urls().tiki_search.as_str(), "q"),
                hosts: &["tiki.vn"],
            },
        ]
    })
}

static REPORTS: Mutex<Option<HashMap<(&'static str, String), Value>>> = Mutex::new(None);
static REQUEST: AtomicU64 = AtomicU64::new(1);

fn find(shop: &str, id: &str) -> Result<&'static Shop, String> {
    if !lumina_accounts::account_slot::hex_id(id) {
        return Err("Mã hồ sơ không hợp lệ.".into());
    }
    shops()
        .iter()
        .find(|item| item.id == shop)
        .ok_or_else(|| "Sàn này chưa được hỗ trợ.".to_owned())
}

fn start(shop: &'static Shop, id: &str) -> Result<(), String> {
    let slot = id.to_owned();
    let launch = Launch {
        channel: shop.channel,
        slot: id,
        url: shop.home,
        hosts: shop.hosts,
        script: SCRIPT,
        mode: Mode::Headed,
    };
    web_profile::ensure(
        &launch,
        Arc::new(move |event| {
            let Event::Data { kind, data } = event else {
                return;
            };
            if kind != "shop" {
                return;
            }
            let Ok(report) = serde_json::from_str::<Value>(&data) else {
                return;
            };
            if let Ok(mut reports) = REPORTS.lock() {
                reports
                    .get_or_insert_with(HashMap::new)
                    .insert((shop.channel, slot.clone()), report);
            }
        }),
    )
}

fn search_url(shop: &Shop, query: &str) -> Result<String, String> {
    let query: String = query.chars().take(100).collect();
    reqwest::Url::parse_with_params(shop.search.0, [(shop.search.1, query)])
        .map(String::from)
        .map_err(|_| "Từ khóa không hợp lệ.".to_owned())
}

fn traffic_error(report: &Value) -> Option<String> {
    let url = report["url"].as_str().unwrap_or_default();
    let text = report["text"].as_str().unwrap_or_default();
    if !url.contains("/verify/traffic/error")
        && !text.to_ascii_lowercase().contains("page unavailable")
    {
        return None;
    }
    let id = text
        .split_once("ID:")
        .and_then(|(_, rest)| rest.split_whitespace().next())
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 64
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        });
    Some(match id {
        Some(id) => {
            format!("Shopee đang chặn trang này. Lumina đã dừng thao tác. Mã lỗi Shopee: {id}.")
        }
        None => "Shopee đang chặn trang này. Lumina đã dừng thao tác; hãy thử lại sau.".to_owned(),
    })
}

/// Hỏi trang đang mở cho tới khi nhận đúng báo cáo của lần hỏi này (trang vừa chuyển thì hỏi lại).
fn look(shop: &'static Shop, id: &str) -> Result<Value, String> {
    let request = REQUEST.fetch_add(1, Ordering::SeqCst);
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        web_profile::eval(
            shop.channel,
            id,
            &format!("window.__veyraShop&&window.__veyraShop.report({request})"),
        )?;
        // Có báo cáo là đi tiếp ngay; trang đang tải thì hỏi lại sau vài nhịp.
        for _ in 0..6 {
            std::thread::sleep(POLL);
            let found = REPORTS.lock().ok().and_then(|reports| {
                reports
                    .as_ref()?
                    .get(&(shop.channel, id.to_owned()))
                    .cloned()
            });
            if let Some(report) = found.filter(|report| report["id"].as_u64() == Some(request)) {
                if shop.id == "shopee" {
                    if let Some(message) = traffic_error(&report) {
                        return Err(message);
                    }
                }
                return Ok(report);
            }
        }
    }
    Err("Trang chưa đọc được. Kiểm tra cửa sổ Trình duyệt Lumina.".into())
}

/// Mở cửa sổ để người dùng đăng nhập (hoặc đưa nó ra trước).
pub fn open(shop: &str, id: &str) -> Result<(), String> {
    let shop = find(shop, id)?;
    start(shop, id)?;
    web_profile::focus(shop.channel, id)
}

fn action_script(shop: &Shop, name: &str, action: &Value) -> Result<Option<String>, String> {
    Ok(match name {
        "look" => None,
        "search" => Some(format!(
            "location.assign({})",
            json!(search_url(
                shop,
                action["query"].as_str().unwrap_or_default()
            )?)
        )),
        "click" | "type" | "scroll" | "back" => Some(format!(
            "window.__veyraShop&&window.__veyraShop.act({})",
            json!({ "action": name, "ref": action["ref"].as_u64(), "text": action["text"].as_str().map(|text| text.chars().take(200).collect::<String>()) })
        )),
        _ => return Err("Thao tác không được hỗ trợ.".into()),
    })
}

/// Làm một thao tác rồi trả về những gì trang đang hiện.
pub fn step(shop: &str, id: &str, action: &Value) -> Result<Value, String> {
    let shop = find(shop, id)?;
    start(shop, id)?;
    let name = action["action"].as_str().unwrap_or("look");
    // Đặt lại mỗi lượt vì trang mới tải lại là mất.
    if let (Some(lat), Some(lng)) = (action["geo"]["lat"].as_f64(), action["geo"]["lng"].as_f64()) {
        web_profile::eval(
            shop.channel,
            id,
            &format!("window.__veyraShop&&window.__veyraShop.locate({lat},{lng})"),
        )?;
    }
    let script = action_script(shop, name, action)?;
    if let Some(script) = script {
        web_profile::eval(shop.channel, id, &script)?;
        std::thread::sleep(if matches!(name, "search" | "back" | "click") {
            LOAD
        } else {
            SETTLE
        });
    }
    look(shop, id)
}

/// Đọc trang đang mở trong Chrome của trợ lý; `report` để lại kết quả trong trang.
fn look_ai(shop: &'static Shop) -> Result<Value, String> {
    let request = REQUEST.fetch_add(1, Ordering::SeqCst);
    let expression = format!(
        "if(!window.__veyraShop){{window.__luminaBridge=(a,b,data)=>{{window.__veyraReport=data}};\n{SCRIPT}}}\nwindow.__veyraShop.report({request});window.__veyraReport"
    );
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        // Trang đang chuyển thì chưa đọc được: đợi rồi hỏi lại.
        let data = crate::shop_chrome::eval(shop.home, shop.hosts, &expression)?;
        let report = data
            .as_str()
            .and_then(|text| serde_json::from_str::<Value>(text).ok());
        if let Some(report) = report.filter(|report| report["id"].as_u64() == Some(request)) {
            return match traffic_error(&report) {
                Some(message) => Err(message),
                None => Ok(report),
            };
        }
        std::thread::sleep(SETTLE);
    }
    Err("Trang chưa đọc được. Kiểm tra cửa sổ Chrome của trợ lý.".into())
}

/// Một thao tác trong Chrome của trợ lý. Hiện chỉ bật cho Shopee.
pub fn step_ai(shop: &str, action: &Value) -> Result<Value, String> {
    let shop = shops()
        .iter()
        .find(|item| item.id == shop && item.id == "shopee")
        .ok_or_else(|| "Trợ lý mới điều khiển được Shopee.".to_owned())?;
    let name = action["action"].as_str().unwrap_or("look");
    if let Some(script) = action_script(shop, name, action)? {
        crate::shop_chrome::eval(shop.home, shop.hosts, &script)?;
        std::thread::sleep(if matches!(name, "search" | "back" | "click") {
            LOAD
        } else {
            SETTLE
        });
    }
    look_ai(shop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_shops_and_ids_and_encodes_the_query() {
        assert!(find("shopee", &"a".repeat(32)).is_ok());
        assert!(find("shopee", "../x").is_err());
        assert!(find("evil", &"a".repeat(32)).is_err());
        assert_eq!(
            search_url(&shops()[0], "a&b=1").unwrap(),
            "https://shopee.vn/search?keyword=a%26b%3D1"
        );
    }
    #[test]
    fn traffic_block_stops_shopee_and_includes_its_error_id() {
        let report = json!({
            "url": "https://shopee.vn/verify/traffic/error",
            "text": "Page Unavailable Sorry something went wrong. ID: 343db1a3d3-b57c-48df-9221-8d1528272299 Back to Home Page"
        });
        let message = traffic_error(&report).unwrap();
        assert!(message.contains("đã dừng thao tác"));
        assert!(message.contains("343db1a3d3-b57c-48df-9221-8d1528272299"));
    }

    #[test]
    fn normal_shop_page_is_not_a_traffic_block() {
        let report = json!({ "url": "https://shopee.vn/", "text": "Trang chủ Shopee" });
        assert!(traffic_error(&report).is_none());
    }
}
