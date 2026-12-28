// Mọi câu chữ gửi cho model nằm trong thư mục này: sửa giọng điệu hay luật ở đây. App desktop chỉ gửi loại việc và dữ liệu
// qua lệnh `ai_prompt_build`. Bản dự phòng cho chế độ chạy trên trình duyệt (không có CLI) ở `desktop/src/prompts/browser.ts`;
// hai bản được giữ giống nhau từng byte bằng `fixtures/ai-prompts.json`.
//
// Giới hạn độ dài đếm theo đơn vị UTF-16 như `String.slice` của JavaScript.

mod agent;
mod inbox;
mod video;

use serde::{Deserialize, Serialize};

/// Một yêu cầu dựng prompt: `{"kind": "...", ...dữ liệu}`.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum PromptSpec {
    Agent {
        title: String,
        summary: String,
        history: Vec<agent::HistoryLine>,
        request: String,
        attachments: Vec<agent::Attachment>,
        reply_options: bool,
    },
    ReplySuggestion {
        title: String,
        context: String,
        request: inbox::ReplyRequest,
        previous: Option<Vec<String>>,
        quoted: Option<inbox::Quoted>,
    },
    ChatNote {
        title: String,
        context: String,
        request: String,
    },
    Schedule {
        /// Giờ địa phương của người dùng, dạng YYYY-MM-DDTHH:mm.
        local_now: String,
        /// 0 là Chủ nhật.
        weekday: usize,
        context: String,
        request: String,
    },
    AutoReply {
        names: Vec<String>,
        /// Khóa giọng điệu theo nhãn (customer, parents, ...); rỗng nếu không có.
        tone: String,
        instructions: Vec<String>,
        custom: String,
        recipient: Option<String>,
        self_name: Option<String>,
        icons: bool,
        incoming: String,
    },
    WorkspaceChat {
        history: Vec<agent::Turn>,
        command: Option<agent::ChatCommand>,
        task: String,
        source: Option<agent::Source>,
    },
    StickerIdea {
        gif: bool,
        moods: Vec<String>,
        style: String,
        subject: String,
        character: String,
        variant: Option<inbox::Variant>,
    },
    VideoScript {
        idea: String,
        style: Option<video::Style>,
        style_labels: Vec<String>,
    },
    VideoCharacters {
        script: String,
        reference_names: Vec<String>,
    },
    VideoSetting {
        script: String,
        reference_names: Vec<String>,
    },
    VideoSplit {
        script: String,
        style_label: Option<String>,
        characters: String,
        setting: String,
    },
    FlowRetry {
        prompt: String,
    },
    VideoGuide {
        duration_seconds: Option<serde_json::Number>,
    },
    SeoIdeas {
        source: String,
    },
    SeoOutline {
        idea: String,
        source: String,
    },
    SeoPost {
        outline: String,
    },
    SceneStill {
        role: video::Role,
        profile: Option<String>,
        brief: Option<String>,
    },
    SceneVideo {
        description: String,
        style: Option<String>,
        character_description: Option<String>,
        setting_description: Option<String>,
    },
    ReferenceImage {
        role_name: String,
        style: Option<String>,
        description: String,
        still: bool,
    },
}

pub fn build(spec: PromptSpec) -> Result<String, String> {
    use PromptSpec as Spec;
    Ok(match spec {
        Spec::Agent {
            title,
            summary,
            history,
            request,
            attachments,
            reply_options,
        } => agent::agent(
            &title,
            &summary,
            &history,
            &request,
            &attachments,
            reply_options,
        ),
        Spec::ReplySuggestion {
            title,
            context,
            request,
            previous,
            quoted,
        } => inbox::reply_suggestion(
            &title,
            &context,
            &request,
            previous.as_deref(),
            quoted.as_ref(),
        ),
        Spec::ChatNote {
            title,
            context,
            request,
        } => inbox::chat_note(&title, &context, &request),
        Spec::Schedule {
            local_now,
            weekday,
            context,
            request,
        } => inbox::schedule(&local_now, weekday, &context, &request)?,
        Spec::AutoReply {
            names,
            tone,
            instructions,
            custom,
            recipient,
            self_name,
            icons,
            incoming,
        } => inbox::auto_reply(inbox::AutoReply {
            names: &names,
            tone: &tone,
            instructions: &instructions,
            custom: &custom,
            recipient: recipient.as_deref(),
            self_name: self_name.as_deref(),
            icons,
            incoming: &incoming,
        }),
        Spec::WorkspaceChat {
            history,
            command,
            task,
            source,
        } => agent::workspace_chat(&history, command, &task, source.as_ref())?,
        Spec::StickerIdea {
            gif,
            moods,
            style,
            subject,
            character,
            variant,
        } => inbox::sticker_idea(gif, &moods, &style, &subject, &character, variant.as_ref()),
        Spec::VideoScript {
            idea,
            style,
            style_labels,
        } => video::script(&idea, style.as_ref(), &style_labels),
        Spec::VideoCharacters {
            script,
            reference_names,
        } => video::characters(&script, &reference_names),
        Spec::VideoSetting {
            script,
            reference_names,
        } => video::setting(&script, &reference_names),
        Spec::VideoSplit {
            script,
            style_label,
            characters,
            setting,
        } => video::split(&script, style_label.as_deref(), &characters, &setting),
        Spec::FlowRetry { prompt } => video::retry(&prompt),
        Spec::VideoGuide { duration_seconds } => video::guide(duration_seconds.as_ref()),
        Spec::SeoIdeas { source } => agent::seo_ideas(&source),
        Spec::SeoOutline { idea, source } => agent::seo_outline(&idea, &source),
        Spec::SeoPost { outline } => agent::seo_post(&outline),
        Spec::SceneStill {
            role,
            profile,
            brief,
        } => video::scene_still(role, profile.as_deref(), brief.as_deref()),
        Spec::SceneVideo {
            description,
            style,
            character_description,
            setting_description,
        } => video::scene_video(
            &description,
            style.as_deref(),
            character_description.as_deref(),
            setting_description.as_deref(),
        ),
        Spec::ReferenceImage {
            role_name,
            style,
            description,
            still,
        } => video::reference_image(&role_name, style.as_deref(), &description, still),
    })
}

/// Độ dài theo đơn vị UTF-16 (`String.length` của JavaScript).
fn len16(text: &str) -> usize {
    text.encode_utf16().count()
}

/// `text.slice(0, max)` của JavaScript. Nếu điểm cắt rơi giữa một ký tự hai đơn vị thì nửa còn lại thành U+FFFD.
fn head(text: &str, max: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().take(max).collect();
    String::from_utf16_lossy(&units)
}

/// `text.slice(-max)` của JavaScript.
fn tail(text: &str, max: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    String::from_utf16_lossy(&units[units.len().saturating_sub(max)..])
}

/// Khoảng trắng theo JavaScript (`trim`, `\s`), khác `char::is_whitespace` ở U+0085 và U+FEFF.
fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

fn js_trim(text: &str) -> &str {
    text.trim_matches(is_js_space)
}

/// `JSON.stringify` cho chuỗi, mảng chuỗi và struct (giữ thứ tự trường).
fn json<T: Serialize + ?Sized>(value: &T) -> String {
    serde_json::to_string(value).expect("chuỗi và mảng chuỗi luôn mã hóa được")
}

/// Chuỗi tùy chọn khác rỗng, như kiểm tra "truthy" của JavaScript.
fn filled(value: Option<&str>) -> Option<&str> {
    value.filter(|text| !text.is_empty())
}

/// `[...].filter(Boolean).join(separator)`.
fn join_filled<S: AsRef<str>>(parts: &[S], separator: &str) -> String {
    parts
        .iter()
        .map(AsRef::as_ref)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(separator)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn matches_the_original_frontend_prompts_byte_for_byte() {
        let cases: Vec<Value> =
            serde_json::from_str(include_str!("../../fixtures/ai-prompts.json")).unwrap();
        assert!(cases.len() >= 50);
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let spec: PromptSpec = serde_json::from_value(case["spec"].clone())
                .unwrap_or_else(|error| panic!("{name}: {error}"));
            assert_eq!(
                build(spec).unwrap(),
                case["expected"].as_str().unwrap(),
                "{name}"
            );
        }
    }

    #[test]
    fn truncation_inside_a_surrogate_pair_does_not_panic() {
        assert_eq!(head("a😀", 2), "a\u{fffd}");
        assert_eq!(tail("😀a", 2), "\u{fffd}a");
        assert_eq!(head("a", 10), "a");
        assert_eq!(tail("a", 10), "a");
    }

    #[test]
    fn rejects_bad_input() {
        for input in [
            json!({ "kind": "unknown" }),
            json!({ "kind": "flow_retry" }),
            json!({ "kind": "flow_retry", "prompt": "a", "extra": 1 }),
        ] {
            assert!(serde_json::from_value::<PromptSpec>(input).is_err());
        }
        let spec = serde_json::from_value(json!({
            "kind": "schedule", "localNow": "x", "weekday": 7, "context": "", "request": ""
        }))
        .unwrap();
        assert!(build(spec).is_err());
        let spec = serde_json::from_value(json!({
            "kind": "workspace_chat", "history": [], "command": "write", "task": "x".repeat(20000)
        }))
        .unwrap();
        assert_eq!(
            build(spec).unwrap_err(),
            "Nội dung quá dài. Hãy rút ngắn yêu cầu."
        );
    }
}
