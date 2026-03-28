# Telegram Account Security & Backup System

A two-component system (regular Telegram bot + userbot) for securing, backing up, and managing a primary Telegram account.

## Architecture

- **Control Bot** — standard Telegram bot (grammY) that handles all UI and button interactions
- **Userbot** — Telegram client session (GramJS) that connects to the primary account and performs privileged operations
- **Stealth Mode** — userbot session is disguised as a real mobile device (iPhone 15 Pro, iOS 17.4) so it appears as a normal session

## Features

### Core
- **Chat Backup & Export** — full message history + all media (photos, videos, voice, documents, stickers) with incremental backup support
- **Channel Transfer** — promote operator to admin on owned channels
- **Message Deletion** — delete your messages or all messages in a chat
- **Chat Deletion** — permanently delete entire chats
- **Gift Inventory** — view Telegram gifts/collectibles on the account

### Security & Management
- **Active Sessions Monitor** — view and terminate active sessions, with periodic alerts for new sessions
- **2FA Manager** — check 2FA status
- **Privacy Lockdown** — one-button maximum privacy settings
- **Account Activity Log** — continuous logging of account events with suspicious activity alerts
- **Emergency Wipe** — panic button to execute a predefined wipe sequence (configurable via `wipe_config.json`)

### Additional
- **Saved Messages Backup** — export all Saved Messages content
- **Group Management** — list groups, export member lists, batch leave
- **Cloud Drafts Export** — export all cloud drafts
- **Blocked Users Export** — export the full blocklist
- **Scheduled Messages Export** — export all unsent scheduled messages

## Setup

### Prerequisites
- Node.js 18+
- A Telegram Bot token (from @BotFather)
- Telegram API credentials (from https://my.telegram.org)

### Installation

```bash
npm install
```

### Configuration

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

| Variable | Description |
|---|---|
| `PRIMARY_PHONE` | Phone number of the account to secure |
| `PRIMARY_USER_ID` | Telegram user ID of the primary account |
| `OPERATOR_USER_ID` | Telegram user ID of the backup/operator account |
| `BOT_TOKEN` | Bot token from @BotFather |
| `API_ID` | Telegram API ID |
| `API_HASH` | Telegram API Hash |
| `TWO_FA_PASSWORD` | Optional 2FA password |
| `EXPORT_BASE_PATH` | Export directory (default: `./exports`) |

### Emergency Wipe Configuration

Edit `wipe_config.json` to configure the panic button behavior:

```json
{
  "chats_to_delete": [123456789],
  "groups_to_leave": [987654321],
  "clear_saved_messages": true,
  "remove_profile_photo": true,
  "clear_bio": true
}
```

### Build & Run

```bash
# Build
npm run build

# Run
npm start

# Development
npm run dev
```

## Usage

1. Start the bot: `npm start`
2. Open your Telegram bot and send `/start`
3. Authenticate by pressing "Start Authentication" and entering the login code via the inline keypad
4. Use the menu buttons to access all features

### Bot Commands

- `/start` — Main entry point, shows auth or main menu
- `/status` — System status dashboard
- `/menu` — Quick access to main menu

## Authentication Flow

The login code is entered via an **inline numeric keypad** (buttons 0–9, ⌫, ✓) to avoid typing it as a plain text message, which Telegram blocks.

## Export Structure

```
exports/
├── {contact_name}_{user_id}/
│   ├── voice_messages/
│   ├── video_circles/
│   ├── photos/
│   ├── videos/
│   ├── documents/
│   ├── stickers/
│   ├── chat.json
│   └── chat_readable.txt
└── export_metadata.json
```

## Project Structure

```
src/
├── bot/
│   ├── index.ts            # Bot setup & handler registration
│   ├── commands/index.ts   # /start, /status, /menu
│   ├── keyboards/index.ts  # Inline keyboards & UI helpers
│   └── handlers/
│       ├── auth.ts         # Authentication flow
│       ├── backup.ts       # Chat backup & export
│       ├── channels.ts     # Channel transfer
│       ├── sessions.ts     # Session management
│       ├── privacy.ts      # Privacy & 2FA
│       ├── delete.ts       # Message & chat deletion
│       ├── wipe.ts         # Emergency wipe
│       ├── groups.ts       # Group management
│       └── misc.ts         # Gifts, drafts, blocked, scheduled, activity, status
├── userbot/
│   ├── client.ts           # GramJS client with stealth config
│   ├── auth.ts             # Authentication state machine
│   ├── contacts.ts         # Contact & dialog fetching
│   ├── exporter.ts         # Chat export with media download
│   ├── sessions.ts         # Active session management
│   ├── privacy.ts          # Privacy settings & 2FA
│   ├── wipe.ts             # Emergency wipe & message deletion
│   ├── channels.ts         # Channel & group operations
│   ├── gifts.ts            # Gift inventory
│   ├── drafts.ts           # Cloud drafts
│   ├── blocked.ts          # Blocked users
│   ├── scheduled.ts        # Scheduled messages
│   └── activity.ts         # Activity monitoring & alerts
├── shared/
│   ├── config.ts           # Environment config
│   ├── logger.ts           # File & console logger
│   └── types.ts            # TypeScript interfaces
└── index.ts                # Entry point
```

## Security Notes

- All data is stored locally — no cloud storage
- Session is disguised as a real device to avoid detection
- Authorization is restricted to `PRIMARY_USER_ID` and `OPERATOR_USER_ID`
- Sensitive input (codes, passwords) uses inline keypad instead of text messages
- All operations require confirmation for destructive actions
