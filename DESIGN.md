# Lumina Veyra Design

Detailed UI conventions are documented in [docs/design/ux-ui.md](docs/design/ux-ui.md).

## Zalo inbox

The inbox uses the available workspace as a two-column chat layout: a conversation
list on the left and a flexible conversation panel on the right. The conversation
header and composer frame a separately scrolling message area. Empty and disconnected
states retain the layout, explain the next action, and never invent conversations.
On narrow screens the layout adapts without clipping; disabled controls explain why
messaging is unavailable. Existing connection and messaging behavior remains intact.

The AI video project keeps the app navigation and uses project chat to prepare
content before generation: choose video type and duration, create and select a
script, define character/setting/action, upload reference images, and select
storyboard frames. Long briefs over 1,000 characters are attached as a file.
All of these preparation steps live in Chat AI; the video preview stays centered
in the main workspace with the timeline below it, without duplicate setup panels.
The user explicitly
starts generation after reviewing the summary. Once output is ready,
**Open in editor** opens the existing media/preview/properties/timeline workspace
unchanged. AI-generated content appears only after a configured provider returns
real data; OpenCut handoff capabilities remain pending adapter verification.
See [docs/design/ux-ui.md §4](docs/design/ux-ui.md#4-ai-video-workspace-chat-trái-và-editor).

The AI navigation item opens a separate Lumina Veyra AI desktop window that
reuses the existing `AIWorkspace` without the main navigation. In browser mode,
the same workspace remains inline.

## Interface mockups

### Unified inbox with app sidebar concept

[![Unified inbox with app sidebar concept](docs/design/images/unified-inbox-sidebar-concept.png)](docs/design/images/unified-inbox-sidebar-concept.png)

Illustrative concept only: sample customer data, conversations, channels and
controls do not establish that the pictured features are implemented.

### Unified inbox concept

[![Unified inbox concept](docs/design/images/unified-inbox-concept.png)](docs/design/images/unified-inbox-concept.png)

Illustrative concept only: customer information, messages, channels, groups and
controls shown are examples and do not establish that the features are implemented.

### Customer inbox reference concept

[![Customer inbox reference concept](docs/design/images/customer-groups-reference-concept.png)](docs/design/images/customer-groups-reference-concept.png)

Illustrative concept only: customer data, conversations, groups and controls do
not represent real records or establish that the pictured functions exist.

### Customer groups concept

[![Customer groups concept](docs/design/images/customer-groups-concept.png)](docs/design/images/customer-groups-concept.png)

Illustrative mockup only: customer groups, filtering, example conversations and
other controls shown do not establish that those capabilities are implemented.

### Zalo chat redesign concept

[![Zalo chat redesign concept](docs/design/images/zalo-chat-redesign-concept.png)](docs/design/images/zalo-chat-redesign-concept.png)

Concept only: conversations, messages and controls are illustrative and do not
indicate implemented capabilities or real account data.

### Compact Zalo chat with tags concept

[![Compact Zalo chat with tags](docs/design/images/zalo-chat-compact-tags-concept.png)](docs/design/images/zalo-chat-compact-tags-concept.png)

Illustrative concept only: sample conversations and controls, including tags,
filters, calls and attachments, do not imply that those features are implemented.

### Settings integrations concept

[![Settings integrations concept](docs/design/images/settings-integrations-concept.png)](docs/design/images/settings-integrations-concept.png)

Visual concept for integration cards; actual connection and sync capabilities remain subject to implementation and verification.

### Homepage chat concept

[![Homepage chat concept](docs/design/images/home-chat-concept.png)](docs/design/images/home-chat-concept.png)

Concept for the homepage chat interface.

### Simplified homepage chat concept

[![Simplified homepage chat concept](docs/design/images/home-chat-simple.png)](docs/design/images/home-chat-simple.png)

### Compact homepage chat concept

[![Compact homepage chat concept](docs/design/images/home-chat-compact.png)](docs/design/images/home-chat-compact.png)

### Video editor

[![Video editor mockup](docs/design/images/video-editor-mockup.png)](docs/design/images/video-editor-mockup.png)

Existing post-generation editing workspace. Keep its media panel, preview,
properties, and timeline layout unchanged.

### AI video preparation chat

[![AI video preparation chat mockup](docs/design/images/ai-video-right-chat-mockup.png)](docs/design/images/ai-video-right-chat-mockup.png)

Preparation flow with type/duration, script selection, character/setting/action,
reference uploads, and storyboard selection all inside chat before generation;
the main workspace keeps the centered video preview and timeline below it.

### Content composer

[![Content composer mockup](docs/design/images/content-composer-mockup.png)](docs/design/images/content-composer-mockup.png)

### Overview assistant

[![Overview assistant mockup](docs/design/images/overview-assistant-mockup.png)](docs/design/images/overview-assistant-mockup.png)

### Inbox feedback

[![Inbox feedback mockup](docs/design/images/inbox-feedback-mockup.png)](docs/design/images/inbox-feedback-mockup.png)

### Media library

[![Media library mockup](docs/design/images/media-library-mockup.png)](docs/design/images/media-library-mockup.png)

### Scheduling calendar

[![Scheduling calendar mockup](docs/design/images/scheduling-calendar-mockup.png)](docs/design/images/scheduling-calendar-mockup.png)

### Automation rules

[![Automation rules mockup](docs/design/images/automation-rules-mockup.png)](docs/design/images/automation-rules-mockup.png)

### Existing inbox mockup

[![Existing inbox mockup](docs/design/images/lumina-veyra-inbox-mockup.png)](docs/design/images/lumina-veyra-inbox-mockup.png)
